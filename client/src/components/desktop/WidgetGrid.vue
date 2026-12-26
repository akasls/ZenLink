<script setup lang="ts">
import { ref, computed, defineAsyncComponent, h, watch, nextTick, onMounted, onUnmounted, type Component } from 'vue';
import type Sortable from 'sortablejs';
import {
  Trash2,
  Pencil,
  CopyPlus,
  Minus,
  FolderPlus,
  FolderOpen,
  FolderOutput,
  X,
  AlertTriangle,
} from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import { usePluginStore } from '@/stores/plugins';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useSiteStore } from '@/stores/site';
import { useWeatherStore } from '@/stores/weather';
import { useClockTick } from '@/composables/useClockTick';
import { useLongPress } from '@/composables/useLongPress';
import IosAppIcon from './IosAppIcon.vue';
import { useContextMenu } from '@/composables/useContextMenu';
import { getPluginById } from '@/plugins/registry';
import { isCssBgLight } from '@/utils/wallpaper-color';
import {
  WIDGET_SIZE_DIMS,
  getEditPreviewDeviceMeta,
  getPreviewGridStyle,
  resolveWidgetSpanForDevice,
  summarizePreviewLayout,
} from '@/utils/edit-preview-helpers';
import type { DesktopWidgetInstance, WidgetSize, ZenPluginManifest } from '@/plugins/types';
import type { PluginOpenPayload } from '@/types/plugin-events';

const WidgetConfigDialog = defineAsyncComponent(() => import('./WidgetConfigDialog.vue'));
const UtilityMiniDialog = defineAsyncComponent(() => import('./UtilityMiniDialog.vue'));

const props = defineProps<{
  isLoggedIn: boolean;
}>();

const searchQuery = defineModel<string>('searchQuery', { default: '' });

const emit = defineEmits<{
  openApp: [viewId: string, payload?: PluginOpenPayload];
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
  '6x1': '宽条 6×1',
  '8x1': '长条 8×1',
  '2x2': '卡片 2×2',
  '4x2': '宽屏 4×2',
  full: '通栏居中',
};

const SIZE_SHORT: Record<WidgetSize, string> = {
  '1x1': '1×1',
  '2x1': '2×1',
  '4x1': '4×1',
  '6x1': '6×1',
  '8x1': '8×1',
  '2x2': '2×2',
  '4x2': '4×2',
  full: '通栏',
};

const SIZE_DIMS = WIDGET_SIZE_DIMS;

const isForcedPreview = computed(
  () => pluginStore.editMode && pluginStore.previewDevice !== 'auto'
);
const activePreviewMeta = computed(() =>
  getEditPreviewDeviceMeta(pluginStore.previewDevice)
);
const previewGridStyle = computed(() =>
  isForcedPreview.value ? getPreviewGridStyle(pluginStore.previewDevice) ?? undefined : undefined
);

function getWidgetPreviewSpan(size: WidgetSize) {
  if (!isForcedPreview.value) return null;
  return resolveWidgetSpanForDevice(size, pluginStore.previewDevice);
}

function getWidgetGridItemStyle(size: WidgetSize): Record<string, string> | undefined {
  const span = getWidgetPreviewSpan(size);
  if (!span) return undefined;
  return span.gridRow
    ? { gridColumn: span.gridColumn, gridRow: span.gridRow }
    : { gridColumn: span.gridColumn };
}

function getWidgetSpanClasses(size: WidgetSize): string {
  if (isForcedPreview.value) return '';
  return getSizeClasses(size);
}

const previewCompactIconTileClass = computed(() => {
  if (!isForcedPreview.value) return 'size-[3.375rem] sm:size-[3.625rem]';
  switch (pluginStore.previewDevice) {
    case 'mobile':
      return 'size-[3.125rem]';
    case 'tablet':
      return 'size-[3.375rem]';
    case '2k':
      return 'size-[4rem]';
    case 'desktop':
    default:
      return 'size-[3.625rem]';
  }
});

const previewStandardIconTileClass = computed(() => {
  if (!isForcedPreview.value) return 'size-[3.5rem] sm:size-[3.75rem] 2xl:size-[4.25rem]';
  switch (pluginStore.previewDevice) {
    case 'mobile':
      return 'size-[3.125rem]';
    case 'tablet':
      return 'size-[3.5rem]';
    case '2k':
      return 'size-[4.25rem]';
    case 'desktop':
    default:
      return 'size-[3.75rem]';
  }
});

const previewIconLabelClass = computed(() => {
  if (!isForcedPreview.value) return 'max-w-[4.75rem] 2xl:max-w-[5.5rem] text-[11px] sm:text-xs';
  switch (pluginStore.previewDevice) {
    case 'mobile':
      return 'max-w-[4.25rem] text-[11px]';
    case '2k':
      return 'max-w-[5.5rem] text-xs';
    case 'tablet':
    case 'desktop':
    default:
      return 'max-w-[4.75rem] text-xs';
  }
});

function getFullWidgetMinHeightClass(pluginId: string): string {
  if (!isForcedPreview.value) {
    return pluginId === 'desktop-clock' ? 'min-h-[5.5rem] sm:min-h-[6.25rem]' : 'min-h-[3.5rem] mb-1 sm:mb-2';
  }
  switch (pluginStore.previewDevice) {
    case 'mobile':
      return pluginId === 'desktop-clock' ? 'min-h-[5rem]' : 'min-h-[3.25rem] mb-1';
    case '2k':
      return pluginId === 'desktop-clock' ? 'min-h-[7rem]' : 'min-h-[4rem] mb-2';
    case 'tablet':
    case 'desktop':
    default:
      return pluginId === 'desktop-clock' ? 'min-h-[6rem]' : 'min-h-[3.5rem] mb-1.5';
  }
}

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

const WidgetLoadingFallback = {
  render: () =>
    h(
      'div',
      { class: 'h-full w-full flex items-center justify-center p-3 animate-pulse opacity-60' },
      h('span', { class: 'text-xs text-muted-foreground' }, '加载中...')
    ),
};

const WidgetErrorFallback = {
  render: () =>
    h(
      'div',
      { class: 'h-full w-full flex items-center justify-center p-3 text-xs text-muted-foreground' },
      '模块加载失败'
    ),
};

function resolveWidgetComponent(pluginId: string): Component | null {
  const cached = componentCache.get(pluginId);
  if (cached) return cached;
  const plugin = pluginMap.value.get(pluginId) || getPluginById(pluginId);
  if (!plugin?.capabilities.widget) return null;
  const asyncComp = defineAsyncComponent({
    loader: plugin.capabilities.widget.component,
    loadingComponent: WidgetLoadingFallback,
    errorComponent: WidgetErrorFallback,
    delay: 120,
  });
  componentCache.set(pluginId, asyncComp);
  return asyncComp;
}

function getPlugin(pluginId: string): ZenPluginManifest | undefined {
  return pluginMap.value.get(pluginId) || getPluginById(pluginId);
}

function getWidgetCardStyle(w: DesktopWidgetInstance): Record<string, string> {
  const style: Record<string, string> = {};
  const cfg = w.config || {};
  if (cfg.customRadius && /^\d+$/.test(String(cfg.customRadius))) {
    style.borderRadius = `${cfg.customRadius}px`;
  } else {
    style.borderRadius = 'var(--zen-widget-radius, 17px)';
  }
  const op = Number(cfg.cardOpacity);
  if (Number.isFinite(op) && op >= 40 && op < 100) {
    style.opacity = String(op / 100);
  }
  if (typeof cfg.headerBg === 'string' && cfg.headerBg.trim()) {
    style['--zen-widget-header-bg'] = cfg.headerBg.trim();
  }
  if (typeof cfg.cardBg === 'string' && cfg.cardBg.trim()) {
    style['--zen-widget-card-bg'] = cfg.cardBg.trim();
  }
  return style;
}

function getWidgetCustomClasses(w: DesktopWidgetInstance): string[] {
  const cfg = w.config || {};
  const cls: string[] = [];
  const headerBg = typeof cfg.headerBg === 'string' ? cfg.headerBg.trim() : '';
  const cardBg = typeof cfg.cardBg === 'string' ? cfg.cardBg.trim() : '';
  if (headerBg) {
    cls.push('zen-has-custom-header');
    const headerIsLight = isCssBgLight(headerBg);
    cls.push(headerIsLight === true ? 'zen-custom-header-light' : 'zen-custom-header-dark');
  }
  if (cardBg) {
    cls.push('zen-custom-card-bg');
  }
  if (cfg.textColor === 'light') {
    cls.push('zen-custom-text-light');
  } else if (cfg.textColor === 'dark') {
    cls.push('zen-custom-text-dark');
  } else if (cardBg) {
    const cardIsLight = isCssBgLight(cardBg);
    if (cardIsLight === false) {
      cls.push('zen-custom-text-light');
    } else if (cardIsLight === true) {
      cls.push('zen-custom-text-dark');
    }
  }
  return cls;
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
    case '6x1':
      return 'col-span-4 sm:col-span-6 row-span-1';
    case '8x1':
      return 'col-span-4 sm:col-span-6 md:col-span-8 lg:col-span-8 row-span-1';
    case '4x2':
      return 'col-span-4 row-span-2';
    case 'full':
      return 'col-span-full';
    case '2x2':
    default:
      return 'col-span-2 row-span-2';
  }
}

// ===== Utility Mini-Popup & iPadOS Plugin Folder Overlay =====
const activeUtilityWidget = ref<DesktopWidgetInstance | null>(null);
const utilityModalOpen = ref(false);
const utilityModalEverOpened = ref(false);
watch(utilityModalOpen, (isOpen) => {
  if (isOpen) utilityModalEverOpened.value = true;
});
const activeUtilityPlugin = computed(() =>
  activeUtilityWidget.value ? getPlugin(activeUtilityWidget.value.pluginId) : undefined
);

const activeFolderWidgetId = ref<string | null>(null);
const draggingOutPluginId = ref<string | null>(null);
const dragOutPluginOverBackdrop = ref(false);

function onPluginFolderItemDragStart(e: DragEvent, pluginId: string) {
  if (!pluginStore.editMode) {
    e.preventDefault();
    return;
  }
  draggingOutPluginId.value = pluginId;
  dragOutPluginOverBackdrop.value = false;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', pluginId);
  }
}

function onPluginFolderItemDragEnd() {
  draggingOutPluginId.value = null;
  dragOutPluginOverBackdrop.value = false;
}

function onPluginFolderBackdropDragOver(e: DragEvent) {
  if (!pluginStore.editMode || !draggingOutPluginId.value) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  dragOutPluginOverBackdrop.value = true;
}

function onPluginFolderBackdropDrop(e: DragEvent) {
  if (!pluginStore.editMode || !draggingOutPluginId.value) return;
  e.preventDefault();
  const pid = draggingOutPluginId.value;
  draggingOutPluginId.value = null;
  dragOutPluginOverBackdrop.value = false;
  removePluginFromFolder(pid);
  toast.success('已移出文件夹');
}
function isPluginAvailableForGuest(plugin: ZenPluginManifest): boolean {
  if (plugin.id === 'plugin-folder') return true;
  const app = plugin.capabilities.app;
  if (app) {
    if (app.canGuestAccess) return Boolean(app.canGuestAccess(siteStore));
    if (app.requiresAuth) return false;
  }
  if (plugin.capabilities.widget?.requiresAuth) return false;
  return true;
}

const visibleDesktopWidgets = computed(() => {
  if (props.isLoggedIn) return pluginStore.activeWidgets;
  return pluginStore.activeWidgets.filter((w) => {
    const p = getPlugin(w.pluginId);
    return p ? isPluginAvailableForGuest(p) : false;
  });
});

const previewLayoutSummary = computed(() =>
  isForcedPreview.value
    ? summarizePreviewLayout(visibleDesktopWidgets.value, pluginStore.previewDevice)
    : null
);

const activeFolderWidget = computed(() =>
  activeFolderWidgetId.value
    ? visibleDesktopWidgets.value.find((w) => w.id === activeFolderWidgetId.value && w.pluginId === 'plugin-folder') || null
    : null
);
const activeFolderPlugins = computed<ZenPluginManifest[]>(() => {
  if (!activeFolderWidget.value) return [];
  return getFolderItemIds(activeFolderWidget.value)
    .map((id) => getPlugin(id))
    .filter((p): p is ZenPluginManifest => Boolean(p) && (props.isLoggedIn || isPluginAvailableForGuest(p!)));
});

function launchPluginFromFolder(plugin: ZenPluginManifest) {
  activeFolderWidgetId.value = null;
  if (plugin.id === 'settings') {
    if (props.isLoggedIn) emit('openApp', 'admin');
    else emit('openLogin', 'admin');
    return;
  }
  if (plugin.capabilities.app) {
    const viewId = plugin.capabilities.app.viewId;
    if (canOpenAppPlugin(plugin)) emit('openApp', viewId);
    else emit('openLogin', viewId);
    return;
  }
  const tempInstance: DesktopWidgetInstance = {
    id: `temp-${plugin.id}`,
    pluginId: plugin.id,
    size: '1x1',
    config: { ...(plugin.capabilities.widget?.defaultConfig || {}) },
  };
  activeUtilityWidget.value = tempInstance;
  utilityModalOpen.value = true;
}

function removePluginFromFolder(pluginId: string) {
  if (!pluginStore.editMode) return;
  const folder = activeFolderWidget.value;
  if (!folder) return;
  const remaining = getFolderItemIds(folder).filter((id) => id !== pluginId);
  const plugin = getPlugin(pluginId);
  const restoredWidget: DesktopWidgetInstance | null = plugin
    ? {
        id: `w-${pluginId}-${Date.now().toString(36)}`,
        pluginId,
        size: '1x1',
        config: { ...(plugin.capabilities.widget?.defaultConfig || {}) },
      }
    : null;

  const list = [...pluginStore.widgets];
  const idx = list.findIndex((w) => w.id === folder.id);
  if (remaining.length === 0) {
    if (idx >= 0) {
      if (restoredWidget) list.splice(idx, 1, restoredWidget);
      else list.splice(idx, 1);
    }
    pluginStore.reorderWidgets(list);
    activeFolderWidgetId.value = null;
  } else {
    pluginStore.updateWidgetConfig(folder.id, { items: remaining });
    if (restoredWidget) {
      const updated = [...pluginStore.widgets];
      const fIdx = updated.findIndex((w) => w.id === folder.id);
      if (fIdx >= 0) updated.splice(fIdx + 1, 0, restoredWidget);
      else updated.push(restoredWidget);
      pluginStore.reorderWidgets(updated);
    }
  }
}

function renameActivePluginFolder(val: string) {
  if (!activeFolderWidget.value) return;
  const clean = val.trim() || '文件夹';
  pluginStore.updateWidgetConfig(activeFolderWidget.value.id, { title: clean });
}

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
  if (w.pluginId === 'plugin-folder') {
    activeFolderWidgetId.value = w.id;
    return;
  }
  if (pluginStore.editMode) return;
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
  if (!el) return { totalCols: 12, cellW: 92, cellH: 88, gap: 12, gridWidth: 980, gridLeft: 0 };
  const rect = el.getBoundingClientRect();
  const cs = window.getComputedStyle(el);
  const scale = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1;
  const colsArr = cs.gridTemplateColumns.split(' ').filter(Boolean);
  const forcedCols = isForcedPreview.value ? activePreviewMeta.value.gridCols : null;
  const totalCols = Math.max(4, forcedCols || colsArr.length || 12);
  const rawGap =
    (isForcedPreview.value ? activePreviewMeta.value.gapPx : null) ||
    parseFloat(cs.columnGap || cs.gap || '12') ||
    12;
  const rawRowH =
    (isForcedPreview.value ? activePreviewMeta.value.rowHeightPx : null) ||
    parseFloat(cs.gridAutoRows || '') ||
    88;
  const gap = rawGap * scale;
  const cellH = Math.max(36, rawRowH * scale);
  const cellW = Math.max(24, (rect.width - gap * (totalCols - 1)) / totalCols);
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
  if (!pluginStore.editMode) return;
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
const {
  isOpen: ctxOpen,
  x: ctxX,
  y: ctxY,
  data: ctxWidget,
  openAt: openPluginMenuAt,
  close: closeCtxMenu,
} = useContextMenu<DesktopWidgetInstance>({ width: 224, height: 268 });

const ctxPlugin = computed(() => (ctxWidget.value ? getPlugin(ctxWidget.value.pluginId) : undefined));
const desktopPluginFolders = computed(() =>
  pluginStore.activeWidgets.filter((w) => w.pluginId === 'plugin-folder')
);
const NON_FOLDERABLE_PLUGINS = new Set(['plugin-folder', 'desktop-clock', 'desktop-search']);
const canCtxMoveToFolder = computed(
  () => Boolean(ctxWidget.value && !NON_FOLDERABLE_PLUGINS.has(ctxWidget.value.pluginId))
);

function handleCtxMoveToNewFolder() {
  const target = ctxWidget.value;
  closeCtxMenu();
  if (!target) return;
  const idx = desktopPluginFolders.value.length + 1;
  pluginStore.addWidget('plugin-folder', '1x1', {
    title: `文件夹 ${idx}`,
    items: [target.pluginId],
  });
  pluginStore.removeWidget(target.id);
  toast.success(`已创建文件夹 ${idx}`);
}

function handleCtxMoveToFolder(folderId: string) {
  const target = ctxWidget.value;
  closeCtxMenu();
  if (!target) return;
  const folder = desktopPluginFolders.value.find((f) => f.id === folderId);
  if (!folder) return;
  const existing = Array.isArray(folder.config?.items) ? (folder.config.items as string[]) : [];
  if (!existing.includes(target.pluginId)) {
    pluginStore.updateWidgetConfig(folder.id, { items: [...existing, target.pluginId] });
  }
  pluginStore.removeWidget(target.id);
  toast.success(`已移入「${folder.config?.title || '文件夹'}」`);
}

function handleCtxDissolveFolder() {
  const target = ctxWidget.value;
  closeCtxMenu();
  if (!target || target.pluginId !== 'plugin-folder') return;
  const itemIds = getFolderItemIds(target);
  const restored: DesktopWidgetInstance[] = [];
  for (const pid of itemIds) {
    const p = getPlugin(pid);
    if (!p) continue;
    restored.push({
      id: `w-${pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      pluginId: pid,
      size: '1x1',
      config: { ...(p.capabilities.widget?.defaultConfig || {}) },
    });
  }
  const list = [...pluginStore.widgets];
  const idx = list.findIndex((w) => w.id === target.id);
  if (idx >= 0) {
    list.splice(idx, 1, ...restored);
  }
  pluginStore.reorderWidgets(list);
  if (activeFolderWidgetId.value === target.id) {
    activeFolderWidgetId.value = null;
  }
  toast.success('已解散文件夹');
}

function getFolderItemIds(w: DesktopWidgetInstance): string[] {
  return Array.isArray(w.config?.items)
    ? w.config.items.filter((x: any): x is string => typeof x === 'string')
    : [];
}

function openPluginMenu(e: MouseEvent, w: DesktopWidgetInstance) {
  e.preventDefault();
  e.stopPropagation();
  openPluginMenuAt(e.clientX, e.clientY, w);
}

// Mobile Long-Press Gesture (hold 480ms without moving > 8px)
const widgetLongPress = useLongPress<DesktopWidgetInstance>({
  delay: 480,
  moveThreshold: 8,
  shouldIgnore: (e) => {
    const target = e.target as HTMLElement | null;
    return Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'));
  },
  onLongPress: (x, y, w) => {
    suppressNextClick = true;
    openPluginMenuAt(x, y, w);
  },
});
const clearLongPress = widgetLongPress.cancel;
const onWidgetTouchStart = widgetLongPress.onTouchStart;
const onWidgetTouchMove = widgetLongPress.onTouchMove;
const onWidgetTouchEnd = widgetLongPress.onTouchEnd;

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

// ===== Plugin Edit / Config Dialog =====
const editingInstance = ref<DesktopWidgetInstance | null>(null);
const editingPlugin = ref<ZenPluginManifest | null>(null);
const configDialogOpen = ref(false);

function openConfig(w: DesktopWidgetInstance) {
  const plugin = getPlugin(w.pluginId);
  if (!plugin?.capabilities.widget) return;
  editingInstance.value = w;
  editingPlugin.value = plugin;
  configDialogOpen.value = true;
}

function handleSaveConfig(payload: {
  instanceId: string;
  pluginId: string;
  size: WidgetSize;
  config: Record<string, any>;
}) {
  pluginStore.resizeWidget(payload.instanceId, payload.size);
  pluginStore.updateWidgetConfig(payload.instanceId, payload.config);
  if (payload.pluginId === 'weather' && payload.config.city) {
    weatherStore.fetchWeather(String(payload.config.city), true);
  }
  editingInstance.value = null;
  editingPlugin.value = null;
  toast.success('已保存插件配置');
}

// ===== Drag-and-Drop Reordering + Edit-Mode Drag-to-Merge into Folder =====
const gridRef = ref<HTMLElement | null>(null);
const mergeTargetWidgetId = ref<string | null>(null);
let draggingWidgetId: string | null = null;
let lastPointerX = 0;
let lastPointerY = 0;
let sortable: Sortable | null = null;
let sortableInitSeq = 0;
let isUnmounted = false;
let dragEndTimer: ReturnType<typeof setTimeout> | null = null;

function findMergeCandidateAt(clientX: number, clientY: number): string | null {
  if (!draggingWidgetId || !gridRef.value) return null;
  const srcWidget = pluginStore.activeWidgets.find((w) => w.id === draggingWidgetId);
  if (!srcWidget || srcWidget.size !== '1x1' || NON_FOLDERABLE_PLUGINS.has(srcWidget.pluginId)) return null;
  const nodes = gridRef.value.querySelectorAll<HTMLElement>('[data-widget-id][data-mergeable="true"]');
  for (const node of nodes) {
    const wid = node.dataset.widgetId;
    if (!wid || wid === draggingWidgetId) continue;
    const rect = node.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      return wid;
    }
  }
  return null;
}

let dragMoveRafId = 0;

function scheduleMergeHitTest() {
  if (dragMoveRafId) return;
  dragMoveRafId = requestAnimationFrame(() => {
    dragMoveRafId = 0;
    mergeTargetWidgetId.value = findMergeCandidateAt(lastPointerX, lastPointerY);
  });
}

function onEditDragPointerMove(ev: PointerEvent | MouseEvent) {
  lastPointerX = ev.clientX;
  lastPointerY = ev.clientY;
  scheduleMergeHitTest();
}

function onEditDragTouchMove(ev: TouchEvent) {
  const t = ev.touches?.[0];
  if (t) {
    lastPointerX = t.clientX;
    lastPointerY = t.clientY;
    scheduleMergeHitTest();
  }
}

function mergeWidgetsIntoFolder(srcId: string, targetId: string) {
  const list = [...pluginStore.widgets];
  const src = list.find((w) => w.id === srcId);
  const target = list.find((w) => w.id === targetId);
  if (!src || !target || NON_FOLDERABLE_PLUGINS.has(src.pluginId)) return false;

  if (target.pluginId === 'plugin-folder') {
    const existing = Array.isArray(target.config?.items) ? (target.config.items as string[]) : [];
    const nextItems = existing.includes(src.pluginId) ? existing : [...existing, src.pluginId];
    pluginStore.updateWidgetConfig(target.id, { items: nextItems });
    pluginStore.removeWidget(src.id);
    toast.success(`已移入「${target.config?.title || '文件夹'}」`);
    return true;
  }

  if (NON_FOLDERABLE_PLUGINS.has(target.pluginId)) return false;
  const idx = desktopPluginFolders.value.length + 1;
  const folderId = `w-plugin-folder-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const items = Array.from(new Set([target.pluginId, src.pluginId]));
  const nextList: DesktopWidgetInstance[] = [];
  for (const w of list) {
    if (w.id === src.id) continue;
    if (w.id === target.id) {
      nextList.push({
        id: folderId,
        pluginId: 'plugin-folder',
        size: '1x1',
        config: { title: `文件夹 ${idx}`, items },
      });
    } else {
      nextList.push(w);
    }
  }
  pluginStore.reorderWidgets(nextList);
  toast.success(`已合并为「文件夹 ${idx}」`);
  return true;
}

async function initSortable() {
  const seq = ++sortableInitSeq;
  sortable?.destroy();
  sortable = null;
  if (!gridRef.value || !pluginStore.editMode || isUnmounted) return;
  const { default: SortableLib } = await import('sortablejs');
  if (seq !== sortableInitSeq || !gridRef.value || !pluginStore.editMode || isUnmounted) return;
  sortable = SortableLib.create(gridRef.value, {
    animation: 180,
    disabled: !pluginStore.editMode,
    draggable: '.widget-card-item',
    filter: 'input, textarea, select, [data-no-drag]',
    preventOnFilter: false,
    forceFallback: true,
    fallbackOnBody: true,
    fallbackTolerance: 4,
    ghostClass: 'opacity-40',
    delay: 180,
    delayOnTouchOnly: true,
    touchStartThreshold: 6,
    onStart: (evt) => {
      isDragging = true;
      draggingWidgetId = (evt.item as HTMLElement)?.dataset?.widgetId || null;
      mergeTargetWidgetId.value = null;
      if (typeof PointerEvent !== 'undefined') {
        window.addEventListener('pointermove', onEditDragPointerMove, { passive: true });
      } else {
        window.addEventListener('mousemove', onEditDragPointerMove, { passive: true });
        window.addEventListener('touchmove', onEditDragTouchMove, { passive: true });
      }
      clearLongPress();
      closeCtxMenu();
    },
    onMove: (evt, originalEvent) => {
      const srcId = draggingWidgetId || (evt.dragged as HTMLElement)?.dataset?.widgetId || null;
      const relatedEl = evt.related as HTMLElement | null;
      const relatedId = relatedEl?.dataset?.widgetId || null;
      if (srcId && relatedId && relatedId !== srcId && relatedEl?.dataset?.mergeable === 'true') {
        const srcWidget = pluginStore.activeWidgets.find((w) => w.id === srcId);
        if (srcWidget && srcWidget.size === '1x1' && !NON_FOLDERABLE_PLUGINS.has(srcWidget.pluginId)) {
          const ev = originalEvent as MouseEvent | TouchEvent | undefined;
          if (ev && 'clientX' in ev && typeof ev.clientX === 'number' && (ev.clientX !== 0 || ev.clientY !== 0)) {
            lastPointerX = ev.clientX;
            lastPointerY = ev.clientY;
          } else if (ev && 'touches' in ev && ev.touches?.[0]) {
            lastPointerX = ev.touches[0].clientX;
            lastPointerY = ev.touches[0].clientY;
          }
          // Unconditionally freeze 1x1 target icon in place so it never dodges away during merge
          mergeTargetWidgetId.value = relatedId;
          return false;
        }
      }
      mergeTargetWidgetId.value = null;
      return true;
    },
    onEnd: (evt) => {
      if (dragMoveRafId) {
        cancelAnimationFrame(dragMoveRafId);
        dragMoveRafId = 0;
      }
      window.removeEventListener('pointermove', onEditDragPointerMove);
      window.removeEventListener('mousemove', onEditDragPointerMove);
      window.removeEventListener('touchmove', onEditDragTouchMove);
      const srcId = draggingWidgetId;
      const targetId = mergeTargetWidgetId.value || findMergeCandidateAt(lastPointerX, lastPointerY);
      draggingWidgetId = null;
      mergeTargetWidgetId.value = null;

      if (dragEndTimer) clearTimeout(dragEndTimer);
      dragEndTimer = setTimeout(() => {
        dragEndTimer = null;
        isDragging = false;
      }, 150);

      if (srcId && targetId && srcId !== targetId && mergeWidgetsIntoFolder(srcId, targetId)) {
        return;
      }

      if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
      const visible = [...visibleDesktopWidgets.value];
      const moved = visible[evt.oldIndex];
      const targetAtNew = visible[evt.newIndex];
      if (!moved || !targetAtNew) return;
      const fullList = [...pluginStore.widgets];
      const fromIdx = fullList.findIndex((w) => w.id === moved.id);
      if (fromIdx < 0) return;
      fullList.splice(fromIdx, 1);
      const toIdx = fullList.findIndex((w) => w.id === targetAtNew.id);
      const insertAt = toIdx < 0 ? fullList.length : evt.newIndex > evt.oldIndex ? toIdx + 1 : toIdx;
      fullList.splice(insertAt, 0, moved);
      pluginStore.reorderWidgets(fullList);
    },
  });
}

onMounted(() => {
  if (pluginStore.editMode) {
    nextTick(initSortable);
  }
});

watch(
  () => pluginStore.editMode,
  (editing) => {
    if (editing && !sortable) {
      nextTick(initSortable);
    } else {
      sortable?.option('disabled', !editing);
    }
  }
);

watch(
  () => pluginStore.activeWidgets.length,
  () => {
    if (!pluginStore.editMode) return;
    nextTick(() => {
      if (!sortable && gridRef.value) initSortable();
    });
  }
);

function onFolderOverlayKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && activeFolderWidgetId.value) {
    e.preventDefault();
    e.stopImmediatePropagation();
    activeFolderWidgetId.value = null;
  }
}

watch(activeFolderWidgetId, (id) => {
  if (typeof window === 'undefined') return;
  if (id) window.addEventListener('keydown', onFolderOverlayKeydown, true);
  else window.removeEventListener('keydown', onFolderOverlayKeydown, true);
});

onUnmounted(() => {
  isUnmounted = true;
  sortableInitSeq++;
  if (dragEndTimer) {
    clearTimeout(dragEndTimer);
    dragEndTimer = null;
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointermove', onEditDragPointerMove);
    window.removeEventListener('mousemove', onEditDragPointerMove);
    window.removeEventListener('touchmove', onEditDragTouchMove);
    window.removeEventListener('keydown', onFolderOverlayKeydown);
  }
  cleanupActiveResize?.();
  sortable?.destroy();
  sortable = null;
  clearLongPress();
  closeCtxMenu();
});
</script>

<template>
  <section v-if="visibleDesktopWidgets.length > 0" class="w-full">
    <div
      v-if="isForcedPreview && previewLayoutSummary?.warningMessage"
      class="mb-2.5 px-2.5 py-1.5 rounded-xl border backdrop-blur-md flex items-center gap-1.5 text-[11px] leading-snug select-none"
      :class="
        isLight
          ? 'bg-amber-500/15 border-amber-600/30 text-amber-950'
          : 'bg-amber-500/15 border-amber-400/35 text-amber-100'
      "
    >
      <AlertTriangle class="size-3.5 shrink-0 text-amber-500" />
      <span>{{ previewLayoutSummary.warningMessage }}（宽屏下仍保留原始配置尺寸）</span>
    </div>

    <div
      ref="gridRef"
      class="grid grid-flow-dense"
      :class="
        isForcedPreview
          ? ''
          : 'grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-12 gap-3 sm:gap-4 lg:gap-[18px] 2xl:gap-5 auto-rows-[5rem] sm:auto-rows-[5.5rem] md:auto-rows-[5.75rem] lg:auto-rows-[6rem] xl:auto-rows-[6.5rem] 2xl:auto-rows-[7rem] 3xl:auto-rows-[7.25rem]'
      "
      :style="previewGridStyle"
    >
      <template v-for="w in visibleDesktopWidgets" :key="w.id">
        <!-- 形态 0：通栏无框居中插件（时钟 / 搜索框通栏态） -->
        <div
          v-if="w.size === 'full'"
          class="widget-card-item group relative flex items-center justify-center select-none transition-all rounded-2xl"
          :style="getWidgetGridItemStyle(w.size)"
          :class="[
            isForcedPreview ? '' : 'col-span-full',
            getFullWidgetMinHeightClass(w.pluginId),
            resizingId === w.id ? 'opacity-45' : '',
            pluginStore.editMode
              ? 'ring-2 ring-primary/60 cursor-grab active:cursor-grabbing bg-black/5 dark:bg-white/5 px-2'
              : 'pointer-events-none',
          ]"
          @contextmenu="openPluginMenu($event, w)"
          @touchstart.passive="onWidgetTouchStart($event, w)"
          @touchmove.passive="onWidgetTouchMove"
          @touchend="onWidgetTouchEnd"
          @touchcancel="onWidgetTouchEnd"
        >
          <button
            v-if="pluginStore.editMode"
            type="button"
            data-no-drag
            class="absolute -top-1.5 -left-1.5 z-30 size-5 rounded-full bg-zinc-900/85 text-white border border-white/25 flex items-center justify-center shadow-md hover:bg-destructive transition-colors cursor-pointer"
            title="从桌面移除"
            @click.stop="pluginStore.removeWidget(w.id)"
          >
            <Minus class="size-3 stroke-[2.6]" />
          </button>
          <div class="w-full" :class="pluginStore.editMode ? 'pointer-events-none' : ''">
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
          </div>
          <!-- 编辑模式下通栏右下角拖拽缩放手柄 -->
          <div
            v-if="pluginStore.editMode && (getPlugin(w.pluginId)?.capabilities.widget?.sizes?.length || 0) > 1"
            data-no-drag
            class="absolute bottom-0.5 right-0.5 z-30 size-6 cursor-nwse-resize flex items-end justify-end p-1"
            title="拖拽右下角调整组件大小"
            @mousedown.stop
            @pointerdown.stop="startCornerResize($event, w)"
          >
            <span class="block size-2.5 rounded-br-[4px] border-r-2 border-b-2 border-primary" />
          </div>
        </div>

        <!-- 形态 A：多彩 iOS 风格纯图标模式 (1x1) -->
        <div
          v-else-if="w.size === '1x1'"
          :data-widget-id="w.id"
          :data-mergeable="w.pluginId === 'plugin-folder' || !NON_FOLDERABLE_PLUGINS.has(w.pluginId) ? 'true' : undefined"
          class="widget-card-item group relative flex flex-col items-center justify-center select-none transition-all rounded-2xl"
          :style="getWidgetGridItemStyle(w.size)"
          :class="[
            isForcedPreview ? '' : 'col-span-1 row-span-1',
            resizingId === w.id ? 'opacity-45' : '',
            mergeTargetWidgetId === w.id ? 'zen-drag-merge-ring bg-white/20 z-20' : '',
            pluginStore.editMode && mergeTargetWidgetId !== w.id ? 'ring-2 ring-primary/50 cursor-grab active:cursor-grabbing bg-white/10' : '',
          ]"
          @contextmenu="openPluginMenu($event, w)"
          @touchstart.passive="onWidgetTouchStart($event, w)"
          @touchmove.passive="onWidgetTouchMove"
          @touchend="onWidgetTouchEnd"
          @touchcancel="onWidgetTouchEnd"
        >
          <button
            v-if="pluginStore.editMode"
            type="button"
            data-no-drag
            class="absolute -top-1 -left-1 z-30 size-5 rounded-full bg-zinc-900/85 text-white border border-white/25 flex items-center justify-center shadow-md hover:bg-destructive transition-colors cursor-pointer"
            title="从桌面移除"
            @click.stop="pluginStore.removeWidget(w.id)"
          >
            <Minus class="size-3 stroke-[2.6]" />
          </button>
          <button
            type="button"
            class="flex flex-col items-center justify-center gap-1.5 w-full cursor-pointer bg-transparent border-0 p-0 outline-none"
            :class="pluginStore.editMode ? 'ios-edit-jiggle' : ''"
            :title="`${w.config?.title || getPlugin(w.pluginId)?.name}（右键或拖动右下角可可视化调整大小）`"
            @click="handlePureIconClick(w)"
          >
            <!-- 特殊 iOS 实时日历图标 -->
            <div
              v-if="w.pluginId === 'clock-calendar'"
              class="zen-widget-icon-tile rounded-[16px] overflow-hidden bg-white text-zinc-900 flex flex-col group-hover:-translate-y-1 group-active:scale-95"
              :class="previewCompactIconTileClass"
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
              class="zen-os-squircle zen-widget-icon-tile rounded-[16px] flex flex-col items-center justify-center text-white group-hover:-translate-y-1 group-active:scale-95"
              :class="previewCompactIconTileClass"
              style="background: linear-gradient(155deg, #38bdf8 0%, #2563eb 100%)"
            >
              <span class="text-lg font-semibold tabular-nums leading-none">
                {{ weatherStore.data ? `${weatherStore.data.current.temp}°` : '天气' }}
              </span>
              <span class="text-[9px] text-white/85 mt-0.5 truncate max-w-[3rem]">
                {{ weatherStore.data?.city || weatherStore.city }}
              </span>
            </div>

            <!-- 特殊 iOS 2x2 桌面插件文件夹图标 -->
            <div
              v-else-if="w.pluginId === 'plugin-folder'"
              class="zen-widget-icon-tile rounded-[16px] backdrop-blur-xl border p-1.5 grid grid-cols-2 grid-rows-2 gap-1 group-hover:-translate-y-1 group-active:scale-95 shadow-[0_8px_20px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.32)]"
              :class="[
                previewStandardIconTileClass,
                isLight ? 'bg-white/45 border-black/[0.08]' : 'bg-white/[0.2] border-white/[0.25]',
              ]"
            >
              <div
                v-for="pid in getFolderItemIds(w).slice(0, 4)"
                :key="pid"
                class="w-full h-full rounded-[5px] overflow-hidden flex items-center justify-center"
              >
                <IosAppIcon :plugin-id="pid" size="sm" class="!size-full !rounded-[5px]" />
              </div>
              <div
                v-if="getFolderItemIds(w).length === 0"
                class="col-span-2 row-span-2 flex items-center justify-center opacity-70"
              >
                <FolderOpen class="size-5 text-white" />
              </div>
            </div>

            <!-- 专属精绘 iOS Squircle 图标 -->
            <div
              v-else
              class="zen-os-squircle zen-widget-icon-tile rounded-[16px] overflow-hidden group-hover:-translate-y-1 group-active:scale-95"
              :class="previewStandardIconTileClass"
            >
              <IosAppIcon :plugin-id="w.pluginId" size="lg" class="!size-full" />
            </div>

            <span
              class="w-full text-center font-medium truncate leading-tight antialiased text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.88),0_0_8px_rgba(0,0,0,0.45)]"
              :class="previewIconLabelClass"
            >
              {{ w.config?.title || getPlugin(w.pluginId)?.name }}
            </span>
          </button>

          <!-- 仅在编辑模式下显示 1x1 右下角可视化拖拽缩放手柄 -->
          <div
            v-if="pluginStore.editMode && (getPlugin(w.pluginId)?.capabilities.widget?.sizes?.length || 0) > 1"
            data-no-drag
            class="absolute bottom-0 right-0 z-30 size-6 cursor-nwse-resize flex items-end justify-end p-1"
            title="拖动右下角可视化放大为组件卡片"
            @mousedown.stop
            @pointerdown.stop="startCornerResize($event, w)"
          >
            <span class="block size-2.5 rounded-br-[4px] border-r-2 border-b-2 border-primary" />
          </div>
        </div>

        <!-- 形态 B：全量 iOS 实体卡片（外层仅定位不裁切，内层单层 rounded-[17px] overflow-hidden 零重复圆角） -->
        <div
          v-else
          class="widget-card-item group relative flex flex-col"
          :style="getWidgetGridItemStyle(w.size)"
          :class="[
            getWidgetSpanClasses(w.size),
            resizingId === w.id ? 'opacity-45' : '',
            pluginStore.editMode ? 'cursor-grab active:cursor-grabbing' : '',
          ]"
          @contextmenu="openPluginMenu($event, w)"
          @touchstart.passive="onWidgetTouchStart($event, w)"
          @touchmove.passive="onWidgetTouchMove"
          @touchend="onWidgetTouchEnd"
          @touchcancel="onWidgetTouchEnd"
        >
          <button
            v-if="pluginStore.editMode"
            type="button"
            data-no-drag
            class="absolute -top-2 -left-2 z-30 size-5 rounded-full bg-zinc-900/90 text-white border border-white/30 flex items-center justify-center shadow-md hover:bg-destructive transition-colors cursor-pointer"
            title="从桌面移除"
            @click.stop="pluginStore.removeWidget(w.id)"
          >
            <Minus class="size-3 stroke-[2.6]" />
          </button>

          <!-- 多设备预览适配提示徽标（宽卡片在窄屏被自动收窄 / 占满整行时展示） -->
          <div
            v-if="isForcedPreview && getWidgetPreviewSpan(w.size)?.adaptationBadge"
            class="absolute top-1.5 right-1.5 z-30 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/95 text-zinc-950 text-[10px] font-semibold leading-none shadow-sm border border-amber-300/60 pointer-events-none select-none"
            :title="getWidgetPreviewSpan(w.size)?.adaptationHint || undefined"
          >
            <AlertTriangle class="size-2.5 shrink-0 stroke-[2.4]" />
            <span class="font-mono">{{ getWidgetPreviewSpan(w.size)?.adaptationBadge }}</span>
          </div>
          <div
            v-else-if="
              isForcedPreview &&
              getWidgetPreviewSpan(w.size)?.fillsFullRow &&
              (activePreviewMeta.gridCols || 12) <= 8
            "
            class="absolute top-1.5 right-1.5 z-30 inline-flex items-center px-1.5 py-0.5 rounded-full bg-zinc-900/72 text-white/90 text-[10px] font-medium leading-none backdrop-blur-md border border-white/15 pointer-events-none select-none"
            :title="getWidgetPreviewSpan(w.size)?.adaptationHint || undefined"
          >
            <span>整行 · {{ SIZE_SHORT[w.size] }}</span>
          </div>

          <div
            class="flex-1 min-h-0 h-full w-full flex flex-col"
            :style="getWidgetCardStyle(w)"
            :class="[
              isBorderlessWidget(w)
                ? 'bg-transparent border-0 p-1 flex items-center justify-center transition-opacity'
                : w.pluginId === 'desktop-clock' || w.pluginId === 'desktop-search'
                  ? 'zen-os-glass zen-widget-card p-3 sm:p-3.5 backdrop-blur-xl overflow-hidden'
                  : 'zen-widget-card p-0 overflow-hidden',
              useDarkGlass ? 'dark text-foreground' : 'text-foreground',
              pluginStore.editMode ? 'ring-2 ring-primary/65 pointer-events-none select-none' : '',
              ...getWidgetCustomClasses(w),
            ]"
          >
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
          </div>

          <!-- 仅在编辑模式下显示右下角可视化缩放手柄 -->
          <div
            v-if="pluginStore.editMode && (getPlugin(w.pluginId)?.capabilities.widget?.sizes?.length || 0) > 1"
            data-no-drag
            class="absolute bottom-0.5 right-0.5 z-30 size-6 cursor-nwse-resize flex items-end justify-end p-1"
            title="拖拽右下角可视化调整组件大小"
            @mousedown.stop
            @pointerdown.stop="startCornerResize($event, w)"
          >
            <span class="block size-2.5 rounded-br-[4px] border-r-2 border-b-2 border-primary" />
          </div>
        </div>
      </template>

      <!-- Live Visual Grid-Snap Resize Ghost Overlay -->
      <Teleport to="body">
        <div
          v-if="resizeGhost"
          class="fixed z-50 rounded-2xl border-2 border-dashed border-primary bg-primary/15 backdrop-blur-md pointer-events-none transition-[width,height,left] duration-150 ease-out shadow-xl flex items-end justify-end p-2.5"
          :style="{
            left: `${resizeGhost.left}px`,
            top: `${resizeGhost.top}px`,
            width: `${resizeGhost.width}px`,
            height: `${resizeGhost.height}px`,
          }"
        >
          <span class="px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-[11px] font-semibold font-mono shadow-sm">
            {{ resizeGhost.label }}
          </span>
        </div>
      </Teleport>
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
              class="h-6 px-2 rounded-lg text-[11px] border transition-all active:scale-95 cursor-pointer text-center"
              :aria-label="`切换尺寸为 ${SIZE_LABELS[sz] || sz}`"
              :class="
                ctxWidget.size === sz
                  ? 'bg-primary/18 text-primary border-primary/45 font-semibold'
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
          class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.07] active:scale-[0.98] transition-all cursor-pointer text-left"
          @click="handleCtxEdit"
        >
          <Pencil class="size-3.5 text-muted-foreground" />
          <span>编辑插件</span>
        </button>

        <button
          v-if="ctxPlugin.capabilities.widget?.allowMultiple"
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.07] active:scale-[0.98] transition-all cursor-pointer text-left"
          @click="handleCtxDuplicate"
        >
          <CopyPlus class="size-3.5 text-muted-foreground" />
          <span>再添加一个实例</span>
        </button>

        <template v-if="canCtxMoveToFolder">
          <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />
          <button
            type="button"
            class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.07] active:scale-[0.98] transition-all cursor-pointer text-left"
            @click="handleCtxMoveToNewFolder"
          >
            <FolderPlus class="size-3.5 text-muted-foreground" />
            <span>移入新建文件夹</span>
          </button>
          <button
            v-for="folder in desktopPluginFolders"
            :key="folder.id"
            type="button"
            class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.07] active:scale-[0.98] transition-all cursor-pointer text-left"
            @click="handleCtxMoveToFolder(folder.id)"
          >
            <FolderOpen class="size-3.5 text-muted-foreground shrink-0" />
            <span class="truncate">移入「{{ folder.config?.title || '文件夹' }}」</span>
          </button>
        </template>

        <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />

        <button
          v-if="ctxWidget.pluginId === 'plugin-folder'"
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-foreground/[0.07] active:scale-[0.98] transition-all cursor-pointer text-left"
          @click="handleCtxDissolveFolder"
        >
          <FolderOutput class="size-3.5 text-muted-foreground" />
          <span>解散文件夹</span>
        </button>

        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-destructive hover:bg-destructive/15 active:scale-[0.98] transition-all cursor-pointer text-left"
          @click="handleCtxDelete"
        >
          <Trash2 class="size-3.5 text-destructive" />
          <span>{{ ctxWidget.pluginId === 'plugin-folder' ? '删除文件夹' : '从桌面删除' }}</span>
        </button>
      </div>
      </Transition>
    </Teleport>

    <!-- Utility Mini-Window Dialog when clicking a 1x1 utility icon (Lazy-loaded) -->
    <UtilityMiniDialog
      v-if="utilityModalEverOpened || utilityModalOpen"
      v-model:open="utilityModalOpen"
      :widget="activeUtilityWidget"
      :title="activeUtilityWidget?.config?.title || activeUtilityPlugin?.name || ''"
      :widget-component="activeUtilityWidget ? resolveWidgetComponent(activeUtilityWidget.pluginId) : null"
      :is-logged-in="isLoggedIn"
      @open-app="(v: string) => { utilityModalOpen = false; emit('openApp', v); }"
      @open-login="(v: string) => { utilityModalOpen = false; emit('openLogin', v); }"
      @update-config="(patch: Record<string, any>) => activeUtilityWidget && pluginStore.updateWidgetConfig(activeUtilityWidget.id, patch)"
    />

    <!-- Pure iPadOS / iTab Style Plugin Folder Overlay -->
    <Teleport to="body">
      <Transition name="zen-menu-pop">
        <div
          v-if="activeFolderWidget"
          role="dialog"
          aria-modal="true"
          class="fixed inset-0 z-50 bg-black/35 backdrop-blur-xl flex flex-col items-center justify-center p-5 gap-5 transition-colors"
          :class="dragOutPluginOverBackdrop ? 'bg-black/50' : ''"
          @click="activeFolderWidgetId = null"
          @dragover="onPluginFolderBackdropDragOver"
          @drop="onPluginFolderBackdropDrop"
        >
          <input
            :value="activeFolderWidget.config?.title || '文件夹'"
            type="text"
            maxlength="20"
            placeholder="文件夹"
            class="w-full max-w-[18rem] text-center bg-transparent border-0 border-b border-transparent focus:border-white/50 outline-none text-xl font-medium tracking-wide text-white [text-shadow:0_2px_10px_rgba(0,0,0,0.45)] px-2 py-1 transition-colors"
            @click.stop
            @change="renameActivePluginFolder(($event.target as HTMLInputElement).value)"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          />

          <div
            class="w-full max-w-[38rem] min-h-[13.5rem] max-h-[65vh] overflow-y-auto scrollbar-none rounded-[32px] bg-white/55 dark:bg-zinc-900/75 backdrop-blur-2xl border shadow-[0_24px_60px_rgba(0,0,0,0.32)] px-6 sm:px-8 py-6 transition-all"
            :class="dragOutPluginOverBackdrop ? 'border-white/80 dark:border-white/40 scale-[0.985]' : 'border-white/45 dark:border-white/15'"
            @click.stop
            @dragover.stop="dragOutPluginOverBackdrop = false"
            @drop.stop="onPluginFolderItemDragEnd"
          >
            <div
              v-if="activeFolderPlugins.length > 0"
              class="grid grid-cols-4 sm:grid-cols-6 justify-items-start gap-x-4 gap-y-5"
            >
              <div
                v-for="plugin in activeFolderPlugins"
                :key="plugin.id"
                :draggable="pluginStore.editMode"
                class="relative w-[4rem] sm:w-[4.5rem] group flex flex-col items-center gap-1.5 transition-opacity"
                :class="[
                  draggingOutPluginId === plugin.id ? 'opacity-40' : '',
                  pluginStore.editMode ? 'cursor-grab active:cursor-grabbing' : '',
                ]"
                @dragstart="onPluginFolderItemDragStart($event, plugin.id)"
                @dragend="onPluginFolderItemDragEnd"
              >
                <button
                  type="button"
                  class="w-full flex flex-col items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer outline-none"
                  @click="!pluginStore.editMode && launchPluginFromFolder(plugin)"
                >
                  <div class="zen-os-squircle size-[3.5rem] sm:size-[3.75rem] rounded-[16px] overflow-hidden group-hover:-translate-y-0.5 transition-transform">
                    <IosAppIcon :plugin-id="plugin.id" size="lg" />
                  </div>
                  <span class="w-full text-center text-[11px] sm:text-xs font-medium truncate text-zinc-900/90 dark:text-zinc-100">
                    {{ plugin.name }}
                  </span>
                </button>
                <button
                  v-if="pluginStore.editMode"
                  type="button"
                  class="absolute -top-1.5 right-0 size-5 rounded-full bg-zinc-900/80 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer border border-white/30 shadow-xs transition-colors"
                  title="移出文件夹"
                  @click.stop="removePluginFromFolder(plugin.id)"
                >
                  <X class="size-3" />
                </button>
              </div>
            </div>
            <div v-else class="h-36 flex items-center justify-center text-xs text-zinc-700/80 dark:text-zinc-400">
              文件夹为空，编辑模式下可将桌面图标拖拽至此文件夹收纳
            </div>
          </div>

          <div
            class="h-6 flex items-center justify-center text-xs font-medium text-white/90 [text-shadow:0_1px_6px_rgba(0,0,0,0.5)] transition-opacity pointer-events-none"
            :class="draggingOutPluginId !== null ? 'opacity-100' : 'opacity-0'"
          >
            {{ dragOutPluginOverBackdrop ? '松手移出文件夹到桌面' : '拖到空白处可移出文件夹' }}
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Schema-driven Plugin Edit Dialog (Lazy-loaded) -->
    <WidgetConfigDialog
      v-if="configDialogOpen"
      v-model:open="configDialogOpen"
      :instance="editingInstance"
      :plugin="editingPlugin"
      :size-labels="SIZE_LABELS"
      @save="handleSaveConfig"
    />
  </section>
</template>
