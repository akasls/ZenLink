import type { WidgetSize } from '../plugins/types.js';

export type EditPreviewDevice = 'auto' | 'mobile' | 'tablet' | 'desktop' | '2k';

export interface EditPreviewDeviceMeta {
  id: EditPreviewDevice;
  label: string;
  /** Nominal viewport width in px (null for responsive 'auto') */
  width: number | null;
  /** Simulated workspace stage width in px inside the preview frame (null for 'auto') */
  stageWidth: number | null;
  /** Forced grid column count (null for responsive 'auto') */
  gridCols: number | null;
  /** Forced grid auto-row height in px (null for responsive 'auto') */
  rowHeightPx: number | null;
  /** Forced grid gap in px (null for responsive 'auto') */
  gapPx: number | null;
  /** Status bar label displayed at the top of the simulated device frame */
  statusHint: string;
}

export const EDIT_PREVIEW_DEVICES: readonly EditPreviewDeviceMeta[] = [
  {
    id: 'auto',
    label: '自适应',
    width: null,
    stageWidth: null,
    gridCols: null,
    rowHeightPx: null,
    gapPx: null,
    statusHint: '自适应当前窗口',
  },
  {
    id: 'mobile',
    label: '手机',
    width: 390,
    stageWidth: 390,
    gridCols: 4,
    rowHeightPx: 80,
    gapPx: 12,
    statusHint: '手机预览 · 390px · 4列',
  },
  {
    id: 'tablet',
    label: '平板',
    width: 768,
    stageWidth: 768,
    gridCols: 8,
    rowHeightPx: 92,
    gapPx: 16,
    statusHint: '平板预览 · 768px · 8列',
  },
  {
    id: 'desktop',
    label: '桌面',
    width: 1280,
    stageWidth: 1280,
    gridCols: 12,
    rowHeightPx: 96,
    gapPx: 18,
    statusHint: '桌面预览 · 1280px · 12列',
  },
  {
    id: '2k',
    label: '2K',
    width: 2560,
    stageWidth: 1760,
    gridCols: 12,
    rowHeightPx: 116,
    gapPx: 20,
    statusHint: '2K 预览 · 2560px · 12列',
  },
] as const;

const DEVICE_META_MAP = new Map<EditPreviewDevice, EditPreviewDeviceMeta>(
  EDIT_PREVIEW_DEVICES.map((d) => [d.id, d])
);

export function isEditPreviewDevice(value: unknown): value is EditPreviewDevice {
  return typeof value === 'string' && DEVICE_META_MAP.has(value as EditPreviewDevice);
}

export function getEditPreviewDeviceMeta(device: EditPreviewDevice): EditPreviewDeviceMeta {
  return DEVICE_META_MAP.get(device) ?? EDIT_PREVIEW_DEVICES[0];
}

export const WIDGET_SIZE_DIMS: Record<WidgetSize, { cols: number; rows: number }> = {
  '1x1': { cols: 1, rows: 1 },
  '2x1': { cols: 2, rows: 1 },
  '4x1': { cols: 4, rows: 1 },
  '6x1': { cols: 6, rows: 1 },
  '8x1': { cols: 8, rows: 1 },
  '2x2': { cols: 2, rows: 2 },
  '4x2': { cols: 4, rows: 2 },
  full: { cols: 12, rows: 1 },
};

export interface ResolvedWidgetSpan {
  size: WidgetSize;
  configuredCols: number;
  effectiveCols: number;
  rows: number;
  isFull: boolean;
  clamped: boolean;
  fillsFullRow: boolean;
  gridColumn: string;
  gridRow?: string;
  adaptationBadge: string | null;
  adaptationHint: string | null;
}

export function resolveWidgetSpanForCols(size: WidgetSize, targetCols: number): ResolvedWidgetSpan {
  const safeCols = Math.max(1, Math.floor(targetCols));
  if (size === 'full') {
    return {
      size,
      configuredCols: safeCols,
      effectiveCols: safeCols,
      rows: 1,
      isFull: true,
      clamped: false,
      fillsFullRow: true,
      gridColumn: '1 / -1',
      adaptationBadge: null,
      adaptationHint: null,
    };
  }

  const dims = WIDGET_SIZE_DIMS[size] ?? { cols: 2, rows: 2 };
  const effectiveCols = Math.min(dims.cols, safeCols);
  const clamped = dims.cols > safeCols;
  const fillsFullRow = effectiveCols >= safeCols;

  return {
    size,
    configuredCols: dims.cols,
    effectiveCols,
    rows: dims.rows,
    isFull: false,
    clamped,
    fillsFullRow,
    gridColumn: `span ${effectiveCols} / span ${effectiveCols}`,
    gridRow: `span ${dims.rows} / span ${dims.rows}`,
    adaptationBadge: clamped ? `${dims.cols}×${dims.rows}→${effectiveCols}×${dims.rows}` : null,
    adaptationHint: clamped
      ? `原尺寸 ${dims.cols}×${dims.rows} 超出当前 ${safeCols} 列网格，已自动收窄为 ${effectiveCols}×${dims.rows}`
      : fillsFullRow && safeCols <= 8
        ? `在当前 ${safeCols} 列网格中占满整行（${effectiveCols}×${dims.rows}）`
        : null,
  };
}

export function resolveWidgetSpanForDevice(
  size: WidgetSize,
  device: EditPreviewDevice
): ResolvedWidgetSpan | null {
  const meta = getEditPreviewDeviceMeta(device);
  if (!meta.gridCols) return null;
  return resolveWidgetSpanForCols(size, meta.gridCols);
}

export function getPreviewGridStyle(device: EditPreviewDevice): Record<string, string> | null {
  const meta = getEditPreviewDeviceMeta(device);
  if (!meta.gridCols || !meta.rowHeightPx || !meta.gapPx) return null;
  return {
    gridTemplateColumns: `repeat(${meta.gridCols}, minmax(0, 1fr))`,
    gridAutoRows: `${meta.rowHeightPx}px`,
    gap: `${meta.gapPx}px`,
  };
}

export interface PreviewLayoutSummary {
  totalWidgets: number;
  clampedCount: number;
  clampedIds: string[];
  fullRowCount: number;
  warningMessage: string | null;
}

export function summarizePreviewLayout(
  widgets: ReadonlyArray<{ id: string; size: WidgetSize }>,
  device: EditPreviewDevice
): PreviewLayoutSummary {
  const meta = getEditPreviewDeviceMeta(device);
  if (!meta.gridCols) {
    return {
      totalWidgets: widgets.length,
      clampedCount: 0,
      clampedIds: [],
      fullRowCount: 0,
      warningMessage: null,
    };
  }

  const clampedIds: string[] = [];
  let fullRowCount = 0;

  for (const w of widgets) {
    const span = resolveWidgetSpanForCols(w.size, meta.gridCols);
    if (span.clamped) {
      clampedIds.push(w.id);
    }
    if (!span.isFull && span.fillsFullRow) {
      fullRowCount++;
    }
  }

  return {
    totalWidgets: widgets.length,
    clampedCount: clampedIds.length,
    clampedIds,
    fullRowCount,
    warningMessage:
      clampedIds.length > 0
        ? `${clampedIds.length} 个宽组件已自动收窄适配 ${meta.gridCols} 列网格`
        : null,
  };
}

export interface PreviewViewportLayout {
  stageWidth: number;
  scale: number;
  isScaled: boolean;
  scalePercent: number;
  renderedWidth: number;
}

export function computePreviewViewportLayout(
  device: EditPreviewDevice,
  availableWidthPx: number
): PreviewViewportLayout | null {
  const meta = getEditPreviewDeviceMeta(device);
  if (!meta.stageWidth) return null;

  const stageWidth = meta.stageWidth;
  const safeAvail = Number.isFinite(availableWidthPx) && availableWidthPx > 0 ? availableWidthPx : stageWidth;
  const rawScale = safeAvail < stageWidth ? safeAvail / stageWidth : 1;
  const scale = Math.max(0.32, Math.min(1, rawScale));
  const isScaled = scale < 0.995;
  const scalePercent = Math.round(scale * 100);
  const renderedWidth = Math.floor(stageWidth * scale);

  return {
    stageWidth,
    scale,
    isScaled,
    scalePercent,
    renderedWidth,
  };
}
