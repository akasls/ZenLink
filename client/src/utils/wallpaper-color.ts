export interface AdaptivePalette {
  /** Dominant ambient hue RGB [r, g, b] */
  baseRgb: [number, number, number];
  /** Vibrant harmonious accent color as hex */
  accentHex: string;
  /** Extracted HSL for primary hue */
  hue: number;
  sat: number;
  /** Raw image perceptual luminance (0..1) */
  luminance: number;
  /** Whether the wallpaper itself is predominantly light */
  isLight: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0'))
      .join('')
  );
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.slice(0, 6);
  if (full.length !== 6) return [37, 49, 66];
  return [
    parseInt(full.slice(0, 2), 16) || 0,
    parseInt(full.slice(2, 4), 16) || 0,
    parseInt(full.slice(4, 6), 16) || 0,
  ];
}

/**
 * 解析自定义 CSS 背景（纯色 #hex 或 linear-gradient(...)）的感知明暗度，用于组件标题栏与卡片自动配色防撞色
 */
export function isCssBgLight(bg: string | undefined | null): boolean | null {
  if (!bg || typeof bg !== 'string') return null;
  const hexes = bg.match(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g);
  if (!hexes || hexes.length === 0) return null;
  let lumSum = 0;
  for (const h of hexes) {
    const [r, g, b] = hexToRgb(h);
    const lin = (c: number) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    lumSum += 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }
  return lumSum / hexes.length > 0.42;
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
        break;
      case gn:
        h = ((bn - rn) / d + 2) / 6;
        break;
      default:
        h = ((rn - gn) / d + 4) / 6;
        break;
    }
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

export function paletteFromHex(baseHex: string, accentHex?: string, forceMood?: 'light' | 'dark'): AdaptivePalette {
  const rgb = hexToRgb(baseHex);
  const [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  const accentRgb = accentHex ? hexToRgb(accentHex) : rgb;
  const [ah, as] = rgbToHsl(accentRgb[0], accentRgb[1], accentRgb[2]);
  const useHue = as > s + 8 ? ah : h;
  const useSat = Math.max(s, Math.round(as * 0.75));
  return {
    baseRgb: rgb,
    accentHex: accentHex || baseHex,
    hue: useHue,
    sat: useSat,
    luminance: lum,
    isLight: forceMood ? forceMood === 'light' : lum > 0.56,
  };
}

const IMAGE_PALETTE_CACHE = new Map<string, AdaptivePalette>();
const MAX_PALETTE_CACHE = 24;

/**
 * Sample a loaded same-origin or CORS-enabled image via a 32x32 offscreen canvas
 * using 12 hue buckets to find the true dominant wallpaper color (avoiding muddy gray averages).
 */
export function extractPaletteFromImage(img: HTMLImageElement): AdaptivePalette | null {
  const cacheKey = img.currentSrc || img.src || '';
  if (cacheKey) {
    const hit = IMAGE_PALETTE_CACHE.get(cacheKey);
    if (hit) {
      // LRU refresh
      IMAGE_PALETTE_CACHE.delete(cacheKey);
      IMAGE_PALETTE_CACHE.set(cacheKey, hit);
      return hit;
    }
  }
  try {
    const canvas = document.createElement('canvas');
    const size = 32;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let lumSum = 0;
    let count = 0;

    // 12 hue buckets (30deg each) weighted by saturation so chromatic wallpaper tones win
    const buckets = Array.from({ length: 12 }, () => ({ weight: 0, r: 0, g: 0, b: 0, sat: 0 }));
    let bestAccent: [number, number, number] = [59, 130, 246];
    let bestAccentScore = -1;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      rSum += r;
      gSum += g;
      bSum += b;
      lumSum += lum;
      count++;

      const [h, s, l] = rgbToHsl(r, g, b);
      if (s >= 10 && l >= 12 && l <= 88) {
        const bIdx = Math.floor(((h % 360) / 30)) % 12;
        const w = 1 + (s / 25);
        buckets[bIdx].weight += w;
        buckets[bIdx].r += r * w;
        buckets[bIdx].g += g * w;
        buckets[bIdx].b += b * w;
        buckets[bIdx].sat += s * w;
      }

      if (l >= 22 && l <= 76 && s >= 22) {
        const score = s * (1 - Math.abs(l - 48) / 56);
        if (score > bestAccentScore) {
          bestAccentScore = score;
          bestAccent = [r, g, b];
        }
      }
    }

    if (count === 0) return null;
    const avgR = Math.round(rSum / count);
    const avgG = Math.round(gSum / count);
    const avgB = Math.round(bSum / count);
    const avgLum = lumSum / count;

    // Pick strongest hue bucket if wallpaper has real chroma
    let topBucket = buckets[0];
    for (const bk of buckets) {
      if (bk.weight > topBucket.weight) topBucket = bk;
    }

    let domR = avgR;
    let domG = avgG;
    let domB = avgB;
    if (topBucket.weight > count * 0.08) {
      domR = Math.round(topBucket.r / topBucket.weight);
      domG = Math.round(topBucket.g / topBucket.weight);
      domB = Math.round(topBucket.b / topBucket.weight);
    }
    const [domH, domS] = rgbToHsl(domR, domG, domB);

    const result: AdaptivePalette = {
      baseRgb: [domR, domG, domB],
      accentHex: bestAccentScore > 0 ? rgbToHex(...bestAccent) : rgbToHex(domR, domG, domB),
      hue: domH,
      sat: domS,
      luminance: avgLum,
      isLight: avgLum > 0.54,
    };
    if (cacheKey) {
      if (IMAGE_PALETTE_CACHE.size >= MAX_PALETTE_CACHE) {
        const oldest = IMAGE_PALETTE_CACHE.keys().next().value;
        if (oldest) IMAGE_PALETTE_CACHE.delete(oldest);
      }
      IMAGE_PALETTE_CACHE.set(cacheKey, result);
    }
    return result;
  } catch {
    return null;
  }
}

/**
 * Material You / macOS Wallpaper-Adaptive Theming Engine.
 * Drives BOTH ZenOS frosted surfaces AND core Shadcn/Tailwind CSS variables (`--background`,
 * `--card`, `--primary`, `--accent`, `--muted`, `--border`) so every widget, button, switch,
 * input, dialog, and expanded plugin app visibly harmonizes with the active wallpaper.
 */
let lastAppliedCssSignature = '';

export interface AdaptiveStyleOverrides {
  accentColor?: string;
  glassOpacity?: number;
  widgetRadius?: 'compact' | 'standard' | 'soft';
  fontScale?: 'sm' | 'md' | 'lg';
  iconStyle?: 'squircle' | 'rounded' | 'circle' | 'glass';
  widgetTheme?: 'glass' | 'solid' | 'outline' | 'translucent';
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const sn = s / 100;
  const ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function getWcagForegroundForHsl(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(((h % 360) + 360) % 360, s, l);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.36 ? '222 28% 10%' : '0 0% 100%';
}

export function applyAdaptiveCssVars(
  _palette: AdaptivePalette | null,
  useDarkGlass: boolean,
  _enabled: boolean,
  overrides?: AdaptiveStyleOverrides
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const radiusMap = { compact: '12px', standard: '17px', soft: '22px' } as const;
  root.style.setProperty('--zen-widget-radius', radiusMap[overrides?.widgetRadius || 'standard']);
  root.dataset.fontScale = overrides?.fontScale || 'md';
  root.dataset.iconStyle = overrides?.iconStyle || 'squircle';
  root.dataset.widgetTheme = overrides?.widgetTheme || 'glass';
  root.style.removeProperty('font-size');

  const glassAlpha = clamp((overrides?.glassOpacity ?? 94) / 100, 0.55, 1);
  // 插件窗口保持 Apple iOS 高不透明度，避免复杂壁纸透底导致文字发灰看不清
  const windowAlpha = clamp(Math.max(glassAlpha + 0.05, 0.95), 0.95, 0.99);

  // Explicit user-selected theme accent color (defaults to Apple Blue #3b82f6)
  const customHex =
    overrides?.accentColor && /^#[0-9a-fA-F]{6}$/.test(overrides.accentColor)
      ? overrides.accentColor
      : '#3b82f6';
  const [ah, as] = rgbToHsl(...hexToRgb(customHex));
  const isNeutralAccent = as < 15;
  const accentH = isNeutralAccent ? 240 : Math.round(ah);
  const accentSat = isNeutralAccent ? 6 : clamp(Math.round(as), 54, 92);
  // 浅色模式下对偏亮的黄/绿/青色系（42°~190°）适度加深亮度，确保所有主色按钮与 "+" 图标高反差清晰可见
  const lightPrimaryL = isNeutralAccent
    ? 16
    : accentH >= 42 && accentH <= 190
      ? 40
      : 48;
  const darkPrimaryL = isNeutralAccent ? 92 : 58;

  const signature = `ios3:${useDarkGlass ? 'd' : 'l'}:${accentH}:${accentSat}:${lightPrimaryL}:${darkPrimaryL}:${glassAlpha.toFixed(2)}:${overrides?.widgetRadius || 'standard'}:${overrides?.fontScale || 'md'}`;
  if (signature === lastAppliedCssSignature) return;
  lastAppliedCssSignature = signature;

  if (useDarkGlass) {
    // Apple iOS Dark Mode HIG: 清晰的三层灰阶层级（Base #121214 / Secondary #1c1c1e / Elevated Card #262629）
    root.style.setProperty('--zen-glass-bg', `rgba(28, 28, 30, ${glassAlpha.toFixed(2)})`);
    root.style.setProperty('--zen-glass-hover', `rgba(44, 44, 46, ${Math.min(1, glassAlpha + 0.04).toFixed(2)})`);
    root.style.setProperty('--zen-glass-border', `rgba(255, 255, 255, 0.14)`);
    root.style.setProperty('--zen-glass-highlight', `rgba(255, 255, 255, 0.12)`);
    root.style.setProperty('--zen-window-bg', `rgba(18, 18, 20, ${windowAlpha.toFixed(2)})`);
    root.style.setProperty('--zen-window-header', `rgba(28, 28, 30, ${windowAlpha.toFixed(2)})`);
    root.style.setProperty('--zen-window-card', `rgba(38, 38, 41, 0.96)`);
    root.style.setProperty('--zen-menu-bg', `rgba(34, 34, 38, 0.97)`);
    root.style.setProperty('--zen-input-bg', `rgba(255, 255, 255, 0.09)`);
    root.style.setProperty('--zen-accent', `hsl(${accentH}, ${accentSat}%, ${darkPrimaryL}%)`);

    // Core Tailwind / Shadcn tokens (high-contrast iOS dark)
    root.style.setProperty('--background', `240 5% 8%`);
    root.style.setProperty('--foreground', `0 0% 97%`);
    root.style.setProperty('--card', `240 4% 15%`);
    root.style.setProperty('--card-foreground', `0 0% 97%`);
    root.style.setProperty('--popover', `240 4% 14%`);
    root.style.setProperty('--popover-foreground', `0 0% 97%`);
    root.style.setProperty('--primary', `${accentH} ${accentSat}% ${darkPrimaryL}%`);
    root.style.setProperty('--primary-foreground', getWcagForegroundForHsl(accentH, accentSat, darkPrimaryL));
    root.style.setProperty('--secondary', `240 4% 20%`);
    root.style.setProperty('--secondary-foreground', `0 0% 96%`);
    root.style.setProperty('--muted', `240 4% 18%`);
    root.style.setProperty('--muted-foreground', `240 5% 74%`);
    root.style.setProperty('--accent', `${accentH} ${isNeutralAccent ? 6 : clamp(Math.round(accentSat * 0.48), 20, 38)}% 24%`);
    root.style.setProperty('--accent-foreground', `0 0% 98%`);
    root.style.setProperty('--border', `240 4% 26%`);
    root.style.setProperty('--input', `240 4% 26%`);
    root.style.setProperty('--ring', `${accentH} ${accentSat}% ${darkPrimaryL}%`);
  } else {
    // Apple iOS Light Mode HIG: Grouped System Background (#f2f2f7) + 纯白卡片 (#ffffff) + 高对比文字
    root.style.setProperty('--zen-glass-bg', `rgba(255, 255, 255, ${glassAlpha.toFixed(2)})`);
    root.style.setProperty('--zen-glass-hover', `rgba(255, 255, 255, ${Math.min(1, glassAlpha + 0.05).toFixed(2)})`);
    root.style.setProperty('--zen-glass-border', `rgba(60, 60, 67, 0.14)`);
    root.style.setProperty('--zen-glass-highlight', `rgba(255, 255, 255, 0.98)`);
    root.style.setProperty('--zen-window-bg', `rgba(242, 242, 247, ${windowAlpha.toFixed(2)})`);
    root.style.setProperty('--zen-window-header', `rgba(249, 249, 251, ${windowAlpha.toFixed(2)})`);
    root.style.setProperty('--zen-window-card', `rgba(255, 255, 255, 0.98)`);
    root.style.setProperty('--zen-menu-bg', `rgba(255, 255, 255, 0.98)`);
    root.style.setProperty('--zen-input-bg', `rgba(118, 118, 128, 0.11)`);
    root.style.setProperty('--zen-accent', `hsl(${accentH}, ${accentSat}%, ${lightPrimaryL}%)`);

    // Core Tailwind / Shadcn tokens (high-contrast iOS light)
    root.style.setProperty('--background', `240 24% 96%`);
    root.style.setProperty('--foreground', `240 10% 10%`);
    root.style.setProperty('--card', `0 0% 100%`);
    root.style.setProperty('--card-foreground', `240 10% 10%`);
    root.style.setProperty('--popover', `0 0% 100%`);
    root.style.setProperty('--popover-foreground', `240 10% 10%`);
    root.style.setProperty('--primary', `${accentH} ${accentSat}% ${lightPrimaryL}%`);
    root.style.setProperty('--primary-foreground', getWcagForegroundForHsl(accentH, accentSat, lightPrimaryL));
    root.style.setProperty('--secondary', `240 12% 91%`);
    root.style.setProperty('--secondary-foreground', `240 10% 14%`);
    root.style.setProperty('--muted', `240 12% 91%`);
    root.style.setProperty('--muted-foreground', `240 5% 38%`);
    root.style.setProperty('--accent', `${accentH} ${isNeutralAccent ? 8 : clamp(Math.round(accentSat * 0.55), 24, 52)}% 93%`);
    root.style.setProperty('--accent-foreground', `240 10% 10%`);
    root.style.setProperty('--border', `240 8% 84%`);
    root.style.setProperty('--input', `240 8% 84%`);
    root.style.setProperty('--ring', `${accentH} ${accentSat}% ${lightPrimaryL}%`);
  }
}
