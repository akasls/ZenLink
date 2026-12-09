<script setup lang="ts">
import { ref, computed, defineAsyncComponent, watch, nextTick, onMounted, onUnmounted, type Component } from 'vue';
import type Sortable from 'sortablejs';
import {
  Plus,
  X,
  SlidersHorizontal,
  Loader2,
  Trash2,
  Pencil,
  ExternalLink,
  CopyPlus,
} from 'lucide-vue-next';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { usePluginStore } from '@/stores/plugins';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useSiteStore } from '@/stores/site';
import { useWeatherStore } from '@/stores/weather';
import { useClockTick } from '@/composables/useClockTick';
import { getPluginById } from '@/plugins/registry';
import type { DesktopWidgetInstance, WidgetSize, ZenPluginManifest } from '@/plugins/types';

const props = defineProps<{
  isLoggedIn: boolean;
}>();

const searchQuery = defineModel<string>('searchQuery', { default: '' });

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
  openLogin: [targetView: string];
  openPluginStore: [];
  openCommandPalette: [];
}>();

const pluginStore = usePluginStore();
const wallpaperStore = useWallpaperStore();
const siteStore = useSiteStore();
const weatherStore = useWeatherStore();

const isLight = computed(() => wallpaperStore.isLightWallpaper);
const useDarkGlass = computed(() => !wallpaperStore.isLightWallpaper);

const SIZE_LABELS: Record<WidgetSize, string> = {
  '1x1': '纯图标 1×1',
  '2x1': '小条 2×1',
  '4x1': '横条 4×1',
  '2x2': '卡片 2×2',
  '4x2': '宽屏 4×2',
  full: '通栏居中',
};

const SIZE_SHORT: Record<WidgetSize, string> = {
  '1x1': '1×1',
  '2x1': '2×1',
  '4x1': '4×1',
  '2x2': '2×2',
  '4x2': '4×2',
  full: '通栏',
};

const SIZE_DIMS: Record<WidgetSize, { cols: number; rows: number }> = {
  '1x1': { cols: 1, rows: 1 },
  '2x1': { cols: 2, rows: 1 },
  '4x1': { cols: 4, rows: 1 },
  '2x2': { cols: 2, rows: 2 },
  '4x2': { cols: 4, rows: 2 },
  full: { cols: 10, rows: 1 },
};

// Live calendar day for authentic iOS 1x1 Calendar icon (auto-refreshes across midnight)
const { now: calendarNow } = useClockTick(false);
const todayMonth = computed(() => `${calendarNow.value.getMonth() + 1}月`);
const todayDay = computed(() => calendarNow.value.getDate());

const pluginMap = computed(() => {
  const map = new Map<string, ZenPluginManifest>();
  for (const p of pluginStore.allPlugins) {
    map.set(p.id, p);
  }
  return map;
});

const componentCache = new Map<string, Component>();

function resolveWidgetComponent(pluginId: string): Component | null {
  const cached = componentCache.get(pluginId);
  if (cached) return cached;
  const plugin = pluginMap.value.get(pluginId) || getPluginById(pluginId);
  if (!plugin?.capabilities.widget) return null;
  const asyncComp = defineAsyncComponent({
    loader: plugin.capabilities.widget.component,
    loadingComponent: {
      template: '<div class="h-full flex items-center justify-center opacity-50"><span class="text-xs">加载中...</span></div>',
    },
    errorComponent: {
      template: '<div class="h-full flex items-center justify-center text-xs text-muted-foreground">模块加载失败</div>',
    },
    delay: 120,
  });
  componentCache.set(pluginId, asyncComp);
  return asyncComp;
}

function getPlugin(pluginId: string): ZenPluginManifest | undefined {
  return pluginMap.value.get(pluginId) || getPluginById(pluginId);
}

function isBorderlessWidget(w: DesktopWidgetInstance): boolean {
  if (w.pluginId === 'desktop-clock') {
    return w.config?.borderless !== false;
  }
  if (w.pluginId === 'desktop-search') {
    return Boolean(w.config?.borderless);
  }
  return false;
}

function getSizeClasses(size: WidgetSize): string {
  switch (size) {
    case '1x1':
      return 'col-span-1 row-span-1';
    case '2x1':
      return 'col-span-2 row-span-1';
    case '4x1':
      return 'col-span-4 row-span-1';
    case '4x2':
      return 'col-span-4 row-span-2';
    case 'full':
      return 'col-span-full';
    case '2x2':
    default:
      return 'col-span-2 row-span-2';
  }
}

// ===== Utility Mini-Popup when clicking a 1x1 pure-icon utility plugin =====
const activeUtilityWidget = ref<DesktopWidgetInstance | null>(null);
const utilityModalOpen = ref(false);
const activeUtilityPlugin = computed(() =>
  activeUtilityWidget.value ? getPlugin(activeUtilityWidget.value.pluginId) : undefined
);

function canOpenAppPlugin(plugin: ZenPluginManifest): boolean {
  if (props.isLoggedIn) return true;
  if (!plugin.capabilities.app?.requiresAuth) {
    if (plugin.capabilities.app?.canGuestAccess) {
      return plugin.capabilities.app.canGuestAccess(siteStore);
    }
    return true;
  }
  return false;
}

let isDragging = false;
let suppressNextClick = false;

function handlePureIconClick(w: DesktopWidgetInstance) {
  if (isDragging || suppressNextClick) {
    suppressNextClick = false;
    return;
  }
  const plugin = getPlugin(w.pluginId);
  if (!plugin) return;

  if (plugin.capabilities.app) {
    const viewId = plugin.capabilities.app.viewId;
    if (canOpenAppPlugin(plugin)) {
      emit('openApp', viewId);
    } else {
      emit('openLogin', viewId);
    }
    return;
  }

  activeUtilityWidget.value = w;
  utilityModalOpen.value = true;
}

// ===== Live Visual Drag-to-Resize (Works on 1x1 Icons, Cards, and Full Banners!) =====
const resizingId = ref<string | null>(null);
const resizePreviewSize = ref<WidgetSize | null>(null);
const resizeGhost = ref<{ left: number; top: number; width: number; height: number; label: string } | null>(null);
let cleanupActiveResize: (() => void) | null = null;

function getGridMetrics() {
  const el = gridRef.value;
  if (!el) return { totalCols: 10, cellW: 92, cellH: 92, gap: 14, gridWidth: 980, gridLeft: 0 };
  const rect = el.getBoundingClientRect();
  const cs = window.getComputedStyle(el);
  const colsArr = cs.gridTemplateColumns.split(' ').filter(Boolean);
  const totalCols = Math.max(4, colsArr.length || 10);
  const gap = parseFloat(cs.columnGap || cs.gap || '14') || 14;
  const cellW = Math.max(64, (rect.width - gap * (totalCols - 1)) / totalCols);
  const cellH = 92;
  return { totalCols, cellW, cellH, gap, gridWidth: rect.width, gridLeft: rect.left };
}

function dimsForSize(sz: WidgetSize, totalCols: number): { cols: number; rows: number } {
  if (sz === 'full') return { cols: totalCols, rows: 1 };
  const d = SIZE_DIMS[sz];
  return { cols: Math.min(d.cols, totalCols), rows: d.rows };
}

function pickClosestSize(targetCols: number, targetRows: number, allowed: WidgetSize[], totalCols: number): WidgetSize {
  let best = allowed[0];
  let bestDist = Infinity;
  for (const sz of allowed) {
    const d = dimsForSize(sz, totalCols);
    const dist = Math.abs(d.cols - targetCols) * 1.15 + Math.abs(d.rows - targetRows) * 1.1;
    if (dist < bestDist) {
      bestDist = dist;
      best = sz;
    }
  }
  return best;
}

function startCornerResize(e: PointerEvent, w: DesktopWidgetInstance) {
  const plugin = getPlugin(w.pluginId);
  const allowed = plugin?.capabilities.widget?.sizes || [];
  if (allowed.length <= 1) return;

  e.preventDefault();
  e.stopPropagation();
  closeCtxMenu();

  const cardEl = (e.currentTarget as HTMLElement)?.closest('.widget-card-item') as HTMLElement | null;
  const startRect = cardEl?.getBoundingClientRect();
  const metrics = getGridMetrics();
  const baseDims = dimsForSize(w.size, metrics.totalCols);
  const startX = e.clientX;
  const startY = e.clientY;
  const originLeft = startRect ? startRect.left : metrics.gridLeft;
  const originTop = startRect ? startRect.top : 120;

  function updateGhost(sz: WidgetSize) {
    const d = dimsForSize(sz, metrics.totalCols);
    const targetW = sz === 'full' ? metrics.gridWidth : d.cols * metrics.cellW + (d.cols - 1) * metrics.gap;
    const targetH = d.rows * metrics.cellH + (d.rows - 1) * metrics.gap;
    const clampedLeft =
      sz === 'full'
        ? metrics.gridLeft
        : Math.min(originLeft, Math.max(metrics.gridLeft, metrics.gridLeft + metrics.gridWidth - targetW));
    resizeGhost.value = {
      left: clampedLeft,
      top: originTop,
      width: targetW,
      height: targetH,
      label: SIZE_SHORT[sz],
    };
  }

  cleanupActiveResize?.();
  resizingId.value = w.id;
  resizePreviewSize.value = w.size;
  updateGhost(w.size);
  isDragging = true;
  suppressNextClick = true;

  let rafId = 0;
  let lastEv: PointerEvent | null = null;

  function applyMove() {
    rafId = 0;
    if (!lastEv) return;
    const dx = lastEv.clientX - startX;
    const dy = lastEv.clientY - startY;
    const desiredW = (startRect ? startRect.width : baseDims.cols * metrics.cellW) + dx;
    const desiredH = (startRect ? startRect.height : baseDims.rows * metrics.cellH) + dy;
    const desiredCols = Math.max(1, Math.min(metrics.totalCols, (desiredW + metrics.gap) / (metrics.cellW + metrics.gap)));
    const desiredRows = Math.max(1, Math.min(2, (desiredH + metrics.gap) / (metrics.cellH + metrics.gap)));
    const nextSz = pickClosestSize(desiredCols, desiredRows, allowed, metrics.totalCols);
    if (nextSz !== resizePreviewSize.value) {
      resizePreviewSize.value = nextSz;
      updateGhost(nextSz);
    }
  }

  function onMove(ev: PointerEvent) {
    lastEv = ev;
    if (!rafId) {
      rafId = requestAnimationFrame(applyMove);
    }
  }

  function detachListeners() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    cleanupActiveResize = null;
  }

  function onUp() {
    detachListeners();
    const next = resizePreviewSize.value;
    resizingId.value = null;
    resizePreviewSize.value = null;
    resizeGhost.value = null;
    setTimeout(() => {
      isDragging = false;
      suppressNextClick = false;
    }, 150);
    if (next && next !== w.size) {
      pluginStore.resizeWidget(w.id, next);
      toast.success(`已调整为 ${SIZE_LABELS[next]}`);
    }
  }

  cleanupActiveResize = detachListeners;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// ===== Right-Click & Mobile Long-Press Context Menu =====
const ctxOpen = ref(false);
const ctxX = ref(0);
const ctxY = ref(0);
const ctxWidget = ref<DesktopWidgetInstance | null>(null);
let ctxBound = false;

const ctxPlugin = computed(() => (ctxWidget.value ? getPlugin(ctxWidget.value.pluginId) : undefined));

function closeCtxMenu() {
  ctxOpen.value = false;
  ctxWidget.value = null;
  if (ctxBound && typeof window !== 'undefined') {
    window.removeEventListener('click', closeCtxMenu);
    window.removeEventListener('scroll', closeCtxMenu, true);
    window.removeEventListener('resize', closeCtxMenu);
    window.removeEventListener('keydown', onCtxEsc);
    window.removeEventListener('zenlink:close-desktop-menus', closeCtxMenu);
    ctxBound = false;
  }
}

function onCtxEsc(e: KeyboardEvent) {
  if (e.key === 'Escape') closeCtxMenu();
}

function openPluginMenuAt(clientX: number, clientY: number, w: DesktopWidgetInstance) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zenlink:close-desktop-menus'));
  }
  const menuW = 224;
  const menuH = 268;
  ctxX.value = Math.min(clientX, Math.max(8, window.innerWidth - menuW - 8));
  ctxY.value = Math.min(clientY, Math.max(8, window.innerHeight - menuH - 8));
  ctxWidget.value = w;
  ctxOpen.value = true;
  if (!ctxBound && typeof window !== 'undefined') {
    ctxBound = true;
    window.addEventListener('click', closeCtxMenu);
    window.addEventListener('scroll', closeCtxMenu, true);
    window.addEventListener('resize', closeCtxMenu);
    window.addEventListener('keydown', onCtxEsc);
    window.addEventListener('zenlink:close-desktop-menus', closeCtxMenu);
  }
}

function openPluginMenu(e: MouseEvent, w: DesktopWidgetInstance) {
  e.preventDefault();
  e.stopPropagation();
  openPluginMenuAt(e.clientX, e.clientY, w);
}

// Mobile Long-Press Gesture (hold 480ms without moving > 8px)
let longPressTimer: ReturnType<typeof setTimeout> | null = null;
let lpStartX = 0;
let lpStartY = 0;

function clearLongPress() {
  if (longPressTimer) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
}

function onWidgetTouchStart(e: TouchEvent, w: DesktopWidgetInstance) {
  if (e.touches.length !== 1) return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
  const t = e.touches[0];
  lpStartX = t.clientX;
  lpStartY = t.clientY;
  clearLongPress();
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    suppressNextClick = true;
    try {
      navigator.vibrate?.(12);
    } catch {}
    openPluginMenuAt(lpStartX, lpStartY, w);
  }, 480);
}

function onWidgetTouchMove(e: TouchEvent) {
  if (!longPressTimer || e.touches.length !== 1) return;
  const t = e.touches[0];
  if (Math.hypot(t.clientX - lpStartX, t.clientY - lpStartY) > 8) {
    clearLongPress();
  }
}

function onWidgetTouchEnd() {
  clearLongPress();
}

function handleCtxOpen() {
  const w = ctxWidget.value;
  closeCtxMenu();
  if (!w) return;
  handlePureIconClick(w);
}

function handleCtxResize(size: WidgetSize) {
  if (!ctxWidget.value) return;
  pluginStore.resizeWidget(ctxWidget.value.id, size);
  closeCtxMenu();
}

function handleCtxEdit() {
  const target = ctxWidget.value;
  closeCtxMenu();
  if (target) openConfig(target);
}

function handleCtxDuplicate() {
  const target = ctxWidget.value;
  const plugin = ctxPlugin.value;
  closeCtxMenu();
  if (!target || !plugin) return;
  pluginStore.addWidget(target.pluginId, target.size, { ...target.config });
  toast.success(`已复制「${plugin.name}」`);
}

function handleCtxDelete() {
  const target = ctxWidget.value;
  const plugin = ctxPlugin.value;
  closeCtxMenu();
  if (!target) return;
  pluginStore.removeWidget(target.id);
  toast.success(`已移除「${plugin?.name || '插件'}」`);
}

function handleCtxAddMore() {
  closeCtxMenu();
  emit('openPluginStore');
}

// ===== Plugin Edit / Config Dialog =====
const editingInstance = ref<DesktopWidgetInstance | null>(null);
const editingPlugin = ref<ZenPluginManifest | null>(null);
const editingForm = ref<Record<string, any>>({});
const editingSize = ref<WidgetSize>('1x1');
const configDialogOpen = ref(false);

function openConfig(w: DesktopWidgetInstance) {
  const plugin = getPlugin(w.pluginId);
  if (!plugin?.capabilities.widget) return;
  editingInstance.value = w;
  editingPlugin.value = plugin;
  editingSize.value = w.size;
  editingForm.value = {
    title: plugin.name,
    ...(plugin.capabilities.widget.defaultConfig || {}),
    ...w.config,
  };
  configDialogOpen.value = true;
}

function saveConfig() {
  if (!editingInstance.value) return;
  const pluginId = editingInstance.value.pluginId;
  pluginStore.resizeWidget(editingInstance.value.id, editingSize.value);
  pluginStore.updateWidgetConfig(editingInstance.value.id, { ...editingForm.value });
  if (pluginId === 'weather' && editingForm.value.city) {
    weatherStore.fetchWeather(String(editingForm.value.city), true);
  }
  configDialogOpen.value = false;
  editingInstance.value = null;
  editingPlugin.value = null;
  toast.success('已保存插件配置');
}

// ===== Drag-and-Drop Reordering =====
const gridRef = ref<HTMLElement | null>(null);
let sortable: Sortable | null = null;

async function initSortable() {
  sortable?.destroy();
  sortable = null;
  if (!gridRef.value) return;
  const { default: SortableLib } = await import('sortablejs');
  if (!gridRef.value) return;
  sortable = SortableLib.create(gridRef.value, {
    animation: 180,
    draggable: '.widget-card-item',
    filter: 'input, textarea, select, [data-no-drag]',
    preventOnFilter: false,
    ghostClass: 'opacity-40',
    delay: 220,
    delayOnTouchOnly: true,
    touchStartThreshold: 6,
    onStart: () => {
      isDragging = true;
      clearLongPress();
      closeCtxMenu();
    },
    onEnd: (evt) => {
      setTimeout(() => {
        isDragging = false;
      }, 150);
      if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
      const list = [...pluginStore.activeWidgets];
      const [moved] = list.splice(evt.oldIndex, 1);
      if (!moved) return;
      list.splice(evt.newIndex, 0, moved);
      pluginStore.reorderWidgets(list);
    },
  });
}

onMounted(() => {
  nextTick(initSortable);
});

watch(
  () => pluginStore.activeWidgets.length,
  () => {
    nextTick(() => {
      if (!sortable && gridRef.value) initSortable();
    });
  }
);

onUnmounted(() => {
  cleanupActiveResize?.();
  sortable?.destroy();
  sortable = null;
  clearLongPress();
  closeCtxMenu();
});
</script>

<template>
  <section v-if="pluginStore.activeWidgets.length > 0 || pluginStore.editMode" class="w-full">
    <div
      ref="gridRef"
      class="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-3 sm:gap-3.5 auto-rows-[5.75rem] grid-flow-dense"
    >
      <template v-for="w in pluginStore.activeWidgets" :key="w.id">
        <!-- 形态 0：通栏无框居中插件（时钟 / 搜索框默认态，同样支持右键改样式与可视化拖拽缩放） -->
        <div
          v-if="w.size === 'full'"
          class="widget-card-item group relative col-span-full flex items-center justify-center select-none transition-opacity"
          :class="[
            w.pluginId === 'desktop-clock' ? 'min-h-[6.5rem]' : 'min-h-[3.75rem]',
            pluginStore.editMode ? 'rounded-2xl ring-1 ring-dashed ring-foreground/30 px-2' : '',
            resizingId === w.id ? 'opacity-45' : '',
          ]"
          @contextmenu="openPluginMenu($event, w)"
          @touchstart.passive="onWidgetTouchStart($event, w)"
          @touchmove.passive="onWidgetTouchMove"
          @touchend="onWidgetTouchEnd"
          @touchcancel="onWidgetTouchEnd"
        >
          <div
            v-if="pluginStore.editMode"
            class="absolute top-1 right-1 z-20 flex items-center gap-1"
            data-no-drag
          >
            <button
              type="button"
              class="size-6 rounded-lg bg-background/85 backdrop-blur border border-border/70 text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer shadow-sm"
              title="编辑插件样式"
              @click.stop="openConfig(w)"
            >
              <SlidersHorizontal class="size-3" />
            </button>
            <button
              type="button"
              class="size-6 rounded-lg bg-destructive text-destructive-foreground flex items-center justify-center cursor-pointer shadow-sm"
              title="移除插件"
              @click.stop="pluginStore.removeWidget(w.id)"
            >
              <X class="size-3" />
            </button>
          </div>

          <div class="w-full">
            <Suspense>
              <component
                :is="resolveWidgetComponent(w.pluginId)"
                :size="w.size"
                :config="w.config"
                :is-logged-in="isLoggedIn"
                :search-query="searchQuery"
                @update:search-query="(val: string) => (searchQuery = val)"
                @open-command-palette="emit('openCommandPalette')"
                @open-app="(v: string, payload?: Record<string, any>) => emit('openApp', v, payload)"
                @open-login="(v: string) => emit('openLogin', v)"
                @update-config="(patch: Record<string, any>) => pluginStore.updateWidgetConfig(w.id, patch)"
              />
              <template #fallback>
                <div class="h-12 flex items-center justify-center text-muted-foreground">
                  <Loader2 class="size-4 animate-spin" />
                </div>
              </template>
            </Suspense>
          </div>

          <!-- 通栏右下角可视化拖拽缩放手柄 -->
          <div
            v-if="(getPlugin(w.pluginId)?.capabilities.widget?.sizes?.length || 0) > 1"
            data-no-drag
            class="absolute bottom-0.5 right-0.5 z-20 size-5 cursor-nwse-resize flex items-end justify-end p-1 opacity-0 group-hover:opacity-65 hover:!opacity-100 transition-opacity"
            title="拖拽右下角可视化调整大小"
            @mousedown.stop
            @pointerdown.stop="startCornerResize($event, w)"
          >
            <span
              class="block size-2 rounded-br-[4px] border-r-2 border-b-2"
              :class="isLight ? 'border-zinc-700/60' : 'border-white/60'"
            />
          </div>
        </div>

        <!-- 形态 A：多彩 iOS 风格纯图标模式 (1x1，同样支持可视化右下角拖拽放大！) -->
        <div
          v-else-if="w.size === '1x1'"
          class="widget-card-item group relative col-span-1 row-span-1 flex flex-col items-center justify-center select-none transition-opacity"
          :class="{ 'opacity-45': resizingId === w.id }"
          @contextmenu="openPluginMenu($event, w)"
          @touchstart.passive="onWidgetTouchStart($event, w)"
          @touchmove.passive="onWidgetTouchMove"
          @touchend="onWidgetTouchEnd"
          @touchcancel="onWidgetTouchEnd"
        >
          <!-- 编辑态删除角标（常态零多余按钮） -->
          <button
            v-if="pluginStore.editMode"
            type="button"
            data-no-drag
            class="absolute -top-0.5 right-0.5 z-20 size-5 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center shadow-md cursor-pointer hover:scale-110 transition-transform"
            title="删除插件"
            @click.stop="pluginStore.removeWidget(w.id)"
          >
            <X class="size-3" />
          </button>

          <button
            type="button"
            class="flex flex-col items-center justify-center gap-1.5 w-full cursor-pointer bg-transparent border-0 p-0 outline-none"
            :title="`${w.config?.title || getPlugin(w.pluginId)?.name}（右键或拖动右下角可可视化调整大小）`"
            @click="handlePureIconClick(w)"
          >
            <!-- 特殊 iOS 实时日历图标 -->
            <div
              v-if="w.pluginId === 'clock-calendar'"
              class="size-[3.375rem] sm:size-[3.625rem] rounded-[16px] overflow-hidden bg-white text-zinc-900 shadow-[0_8px_22px_rgba(0,0,0,0.28)] flex flex-col transition-all duration-200 ease-out group-hover:-translate-y-1 group-active:scale-95 border border-white/40"
            >
              <div class="h-4 bg-gradient-to-b from-red-500 to-red-600 text-white text-[9px] font-semibold flex items-center justify-center tracking-wider">
                {{ todayMonth }}
              </div>
              <div class="flex-1 flex items-center justify-center text-2xl font-bold tabular-nums leading-none tracking-tight">
                {{ todayDay }}
              </div>
            </div>

            <!-- 特殊 iOS 实时天气温度图标 -->
            <div
              v-else-if="w.pluginId === 'weather'"
              class="zen-os-squircle size-[3.375rem] sm:size-[3.625rem] rounded-[16px] flex flex-col items-center justify-center text-white transition-all duration-200 ease-out group-hover:-translate-y-1 group-active:scale-95"
              style="background: linear-gradient(155deg, #38bdf8 0%, #2563eb 100%)"
            >
              <span class="text-lg font-semibold tabular-nums leading-none">
                {{ weatherStore.data ? `${weatherStore.data.current.temp}°` : '天气' }}
              </span>
              <span class="text-[9px] text-white/85 mt-0.5 truncate max-w-[3rem]">
                {{ weatherStore.data?.city || weatherStore.city }}
              </span>
            </div>

            <!-- 通用多彩 iOS Squircle 图标 -->
            <div
              v-else
              class="zen-os-squircle size-[3.375rem] sm:size-[3.625rem] rounded-[16px] flex items-center justify-center text-white transition-all duration-200 ease-out group-hover:-translate-y-1 group-active:scale-95"
              :style="{ background: getPlugin(w.pluginId)?.iconBg || getPlugin(w.pluginId)?.accentColor || '#3f3f46' }"
            >
              <component
                :is="getPlugin(w.pluginId)?.icon"
                class="size-[1.625rem] stroke-[1.85] drop-shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform duration-200 group-hover:scale-105"
              />
            </div>

            <span
              class="w-full max-w-[4.75rem] text-center text-[11px] sm:text-xs font-medium truncate leading-tight"
              :class="
                isLight
                  ? 'text-zinc-800/95'
                  : 'text-white/95 drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]'
              "
            >
              {{ w.config?.title || getPlugin(w.pluginId)?.name }}
            </span>
          </button>

          <!-- 1x1 右下角可视化拖拽缩放手柄（彻底与 SortableJS 隔离，悬停显现精巧圆弧） -->
          <div
            v-if="(getPlugin(w.pluginId)?.capabilities.widget?.sizes?.length || 0) > 1"
            data-no-drag
            class="absolute bottom-0 right-0 z-20 size-5 cursor-nwse-resize flex items-end justify-end p-1 opacity-0 group-hover:opacity-75 hover:!opacity-100 transition-opacity"
            title="拖动右下角可视化放大为组件卡片"
            @mousedown.stop
            @pointerdown.stop="startCornerResize($event, w)"
          >
            <span
              class="block size-2 rounded-br-[4px] border-r-2 border-b-2"
              :class="isLight ? 'border-zinc-700/70' : 'border-white/75'"
            />
          </div>
        </div>

        <!-- 形态 B：壁纸自适应配色毛玻璃组件卡片（时钟/搜索开启无边框时纯净悬浮） -->
        <div
          v-else
          class="widget-card-item group relative rounded-2xl transition-[transform,box-shadow,border-color,background-color,opacity] duration-200 flex flex-col overflow-hidden"
          :class="[
            getSizeClasses(w.size),
            isBorderlessWidget(w)
              ? 'bg-transparent border-0 p-1'
              : 'zen-os-glass p-3 sm:p-3.5 backdrop-blur-xl border',
            useDarkGlass ? 'dark text-foreground' : 'text-foreground',
            pluginStore.editMode ? 'ring-1 ring-white/40' : '',
            resizingId === w.id ? 'opacity-45' : '',
          ]"
          @contextmenu="openPluginMenu($event, w)"
          @touchstart.passive="onWidgetTouchStart($event, w)"
          @touchmove.passive="onWidgetTouchMove"
          @touchend="onWidgetTouchEnd"
          @touchcancel="onWidgetTouchEnd"
        >
          <!-- 仅在编辑布局模式显示编辑/删除按钮（常态悬浮零切换尺寸图标！） -->
          <div
            v-if="pluginStore.editMode"
            class="absolute top-1.5 right-1.5 z-20 flex items-center gap-1"
            data-no-drag
          >
            <button
              type="button"
              class="size-6 rounded-lg bg-background/85 backdrop-blur border border-border/70 text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer shadow-sm"
              title="编辑插件"
              @click.stop="openConfig(w)"
            >
              <SlidersHorizontal class="size-3" />
            </button>
            <button
              type="button"
              class="size-6 rounded-lg bg-destructive text-destructive-foreground flex items-center justify-center cursor-pointer shadow-sm"
              title="删除插件"
              @click.stop="pluginStore.removeWidget(w.id)"
            >
              <X class="size-3" />
            </button>
          </div>

          <div class="flex-1 min-h-0 h-full">
            <Suspense>
              <component
                :is="resolveWidgetComponent(w.pluginId)"
                :size="w.size"
                :config="w.config"
                :is-logged-in="isLoggedIn"
                :search-query="searchQuery"
                @update:search-query="(val: string) => (searchQuery = val)"
                @open-command-palette="emit('openCommandPalette')"
                @open-app="(v: string, payload?: Record<string, any>) => emit('openApp', v, payload)"
                @open-login="(v: string) => emit('openLogin', v)"
                @update-config="(patch: Record<string, any>) => pluginStore.updateWidgetConfig(w.id, patch)"
              />
              <template #fallback>
                <div class="h-full flex items-center justify-center text-muted-foreground">
                  <Loader2 class="size-4 animate-spin" />
                </div>
              </template>
            </Suspense>
          </div>

          <!-- 自由拖拽右下角边缘可视化缩放手柄 -->
          <div
            v-if="(getPlugin(w.pluginId)?.capabilities.widget?.sizes?.length || 0) > 1"
            data-no-drag
            class="absolute bottom-0 right-0 z-20 size-5 cursor-nwse-resize flex items-end justify-end p-1 opacity-0 group-hover:opacity-70 hover:!opacity-100 transition-opacity"
            title="拖拽右下角可视化调整组件大小"
            @mousedown.stop
            @pointerdown.stop="startCornerResize($event, w)"
          >
            <span class="block size-2 rounded-br-[4px] border-r-2 border-b-2 border-foreground/50" />
          </div>
        </div>
      </template>

      <!-- Live Visual Grid-Snap Resize Ghost Overlay -->
      <Teleport to="body">
        <div
          v-if="resizeGhost"
          class="fixed z-50 rounded-2xl border-2 border-dashed border-[#3b82f6] bg-blue-500/15 backdrop-blur-md pointer-events-none transition-[width,height,left] duration-150 ease-out shadow-[0_12px_36px_rgba(37,99,235,0.22)] flex items-end justify-end p-2.5"
          :style="{
            left: `${resizeGhost.left}px`,
            top: `${resizeGhost.top}px`,
            width: `${resizeGhost.width}px`,
            height: `${resizeGhost.height}px`,
          }"
        >
          <span class="px-2 py-0.5 rounded-full bg-[#3b82f6] text-white text-[11px] font-semibold font-mono shadow-sm">
            {{ resizeGhost.label }}
          </span>
        </div>
      </Teleport>

      <!-- Edit Mode Quick Add Icon Tile -->
      <button
        v-if="pluginStore.editMode"
        type="button"
        class="col-span-1 row-span-1 flex flex-col items-center justify-center gap-1.5 select-none cursor-pointer bg-transparent border-0 p-0 outline-none group"
        @click="emit('openPluginStore')"
      >
        <div
          class="size-[3.375rem] sm:size-[3.625rem] rounded-[16px] border border-dashed backdrop-blur-md flex items-center justify-center transition-all group-hover:-translate-y-1"
          :class="
            useDarkGlass
              ? 'border-white/30 bg-white/10 text-white/85 group-hover:bg-white/15'
              : 'border-black/25 bg-white/50 text-zinc-700 group-hover:bg-white/80'
          "
        >
          <Plus class="size-5" />
        </div>
        <span
          class="text-[11px] sm:text-xs font-medium opacity-85"
          :class="isLight ? 'text-zinc-700' : 'text-white/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]'"
        >
          添加插件
        </span>
      </button>
    </div>

    <!-- Right-Click / Long-Press Plugin Context Menu -->
    <Teleport to="body">
      <Transition name="zen-menu-pop">
      <div
        v-if="ctxOpen && ctxWidget && ctxPlugin"
        class="zen-os-menu fixed z-50 w-56 rounded-xl border p-1.5 text-popover-foreground select-none"
        :style="{ left: `${ctxX}px`, top: `${ctxY}px` }"
        @click.stop
        @contextmenu.prevent
      >
        <div class="px-2 py-1 text-[11px] font-medium text-muted-foreground flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5 min-w-0">
            <span
              class="size-4 rounded-[5px] flex items-center justify-center text-white shrink-0"
              :style="{ background: ctxPlugin.iconBg || ctxPlugin.accentColor }"
            >
              <component :is="ctxPlugin.icon" class="size-2.5 stroke-[2.2]" />
            </span>
            <span class="truncate">{{ ctxWidget.config?.title || ctxPlugin.name }}</span>
          </span>
          <span class="font-mono text-[10px] opacity-75 shrink-0">{{ ctxWidget.size }}</span>
        </div>

        <button
          v-if="ctxPlugin.capabilities.app || (ctxPlugin.id !== 'desktop-clock' && ctxPlugin.id !== 'desktop-search')"
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="handleCtxOpen"
        >
          <ExternalLink class="size-3.5 text-muted-foreground" />
          <span>打开「{{ ctxPlugin.name }}」</span>
        </button>

        <!-- Direct Size Switcher -->
        <div
          v-if="(ctxPlugin.capabilities.widget?.sizes?.length || 0) > 1"
          class="px-2 py-1.5 space-y-1.5"
        >
          <div class="text-[10px] text-muted-foreground">调整显示形态 / 大小</div>
          <div class="grid grid-cols-2 gap-1">
            <button
              v-for="sz in ctxPlugin.capabilities.widget!.sizes"
              :key="sz"
              type="button"
              class="h-6 px-2 rounded-lg text-[11px] border transition-colors cursor-pointer text-center"
              :class="
                ctxWidget.size === sz
                  ? 'bg-foreground text-background border-foreground font-semibold'
                  : 'border-border/70 hover:bg-foreground/[0.07] text-foreground'
              "
              @click="handleCtxResize(sz)"
            >
              {{ SIZE_LABELS[sz] || sz }}
            </button>
          </div>
        </div>

        <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />

        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="handleCtxEdit"
        >
          <Pencil class="size-3.5 text-muted-foreground" />
          <span>编辑名称与配置</span>
        </button>

        <button
          v-if="ctxPlugin.capabilities.widget?.allowMultiple"
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="handleCtxDuplicate"
        >
          <CopyPlus class="size-3.5 text-muted-foreground" />
          <span>再添加一个实例</span>
        </button>

        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="handleCtxAddMore"
        >
          <Plus class="size-3.5 text-muted-foreground" />
          <span>添加更多插件...</span>
        </button>

        <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />

        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-destructive hover:bg-destructive/15 transition-colors cursor-pointer text-left"
          @click="handleCtxDelete"
        >
          <Trash2 class="size-3.5 text-destructive" />
          <span>从桌面删除</span>
        </button>
      </div>
      </Transition>
    </Teleport>

    <!-- Utility Mini-Window Dialog when clicking a 1x1 utility icon -->
    <Dialog v-model:open="utilityModalOpen">
      <DialogContent class="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2 text-sm">
            <span
              class="zen-os-squircle size-6 rounded-[7px] flex items-center justify-center text-white shrink-0"
              :style="{ background: activeUtilityPlugin?.iconBg || activeUtilityPlugin?.accentColor }"
            >
              <component :is="activeUtilityPlugin?.icon" class="size-3.5" />
            </span>
            <span>{{ activeUtilityWidget?.config?.title || activeUtilityPlugin?.name }}</span>
          </DialogTitle>
          <DialogDescription class="text-xs">
            右键图标或拖动右下角可将其展开为桌面常驻卡片
          </DialogDescription>
        </DialogHeader>
        <div v-if="activeUtilityWidget" class="min-h-[16rem] pt-1">
          <Suspense>
            <component
              :is="resolveWidgetComponent(activeUtilityWidget.pluginId)"
              size="2x2"
              :config="activeUtilityWidget.config"
              :is-logged-in="isLoggedIn"
              @open-app="(v: string) => { utilityModalOpen = false; emit('openApp', v); }"
              @open-login="(v: string) => { utilityModalOpen = false; emit('openLogin', v); }"
              @update-config="(patch: Record<string, any>) => activeUtilityWidget && pluginStore.updateWidgetConfig(activeUtilityWidget.id, patch)"
            />
          </Suspense>
        </div>
      </DialogContent>
    </Dialog>

    <!-- Schema-driven Plugin Edit Dialog -->
    <Dialog v-model:open="configDialogOpen">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{{ editingPlugin?.name }} · 编辑插件</DialogTitle>
          <DialogDescription>调整显示形态、尺寸与配置项，保存后立即生效。</DialogDescription>
        </DialogHeader>

        <div v-if="editingPlugin?.capabilities.widget" class="space-y-4 py-2">
          <div v-if="editingPlugin.capabilities.widget.sizes.length > 1" class="space-y-1.5">
            <label class="text-xs font-medium text-foreground">显示形态 / 尺寸</label>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                v-for="sz in editingPlugin.capabilities.widget.sizes"
                :key="sz"
                type="button"
                class="h-8 px-3 rounded-xl text-xs border transition-colors cursor-pointer"
                :class="
                  editingSize === sz
                    ? 'bg-foreground text-background border-foreground font-semibold'
                    : 'border-border hover:bg-accent text-foreground'
                "
                @click="editingSize = sz"
              >
                {{ SIZE_LABELS[sz] || sz }}
              </button>
            </div>
          </div>

          <div
            v-if="!(editingPlugin.capabilities.widget.configSchema || []).some((f) => f.key === 'title')"
            class="space-y-1.5"
          >
            <label class="text-xs font-medium text-foreground">自定义显示名称</label>
            <Input v-model="editingForm.title" :placeholder="editingPlugin.name" />
          </div>

          <div
            v-for="field in editingPlugin.capabilities.widget.configSchema || []"
            :key="field.key"
            class="space-y-1.5"
          >
            <label class="text-xs font-medium text-foreground">{{ field.label }}</label>
            <Input
              v-if="field.type === 'text' || field.type === 'date'"
              v-model="editingForm[field.key]"
              :type="field.type"
              :placeholder="field.placeholder"
            />
            <Input
              v-else-if="field.type === 'number'"
              v-model.number="editingForm[field.key]"
              type="number"
              :min="field.min"
              :max="field.max"
            />
            <Textarea
              v-else-if="field.type === 'textarea'"
              v-model="editingForm[field.key]"
              :placeholder="field.placeholder"
              rows="3"
            />
            <div v-else-if="field.type === 'select' && field.options?.length" class="grid grid-cols-2 gap-1.5">
              <button
                v-for="opt in field.options"
                :key="opt.value"
                type="button"
                class="h-8 px-2.5 rounded-xl text-xs border transition-colors cursor-pointer truncate"
                :class="
                  editingForm[field.key] === opt.value
                    ? 'bg-foreground text-background border-foreground font-semibold'
                    : 'border-border hover:bg-accent text-foreground'
                "
                @click="editingForm[field.key] = opt.value"
              >
                {{ opt.label }}
              </button>
            </div>
            <div v-else-if="field.type === 'switch'" class="flex items-center justify-between pt-1">
              <span class="text-xs text-muted-foreground">{{ field.placeholder || field.label }}</span>
              <Switch
                :checked="Boolean(editingForm[field.key])"
                @update:checked="(v: boolean) => (editingForm[field.key] = v)"
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" @click="configDialogOpen = false">取消</Button>
          <Button size="sm" @click="saveConfig">保存设置</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
</template>
