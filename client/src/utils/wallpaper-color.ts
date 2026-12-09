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

/**
 * Sample a loaded same-origin or CORS-enabled image via a 32x32 offscreen canvas
 * using 12 hue buckets to find the true dominant wallpaper color (avoiding muddy gray averages).
 */
export function extractPaletteFromImage(img: HTMLImageElement): AdaptivePalette | null {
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

    return {
      baseRgb: [domR, domG, domB],
      accentHex: bestAccentScore > 0 ? rgbToHex(...bestAccent) : rgbToHex(domR, domG, domB),
      hue: domH,
      sat: domS,
      luminance: avgLum,
      isLight: avgLum > 0.54,
    };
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
export function applyAdaptiveCssVars(
  palette: AdaptivePalette | null,
  useDarkGlass: boolean,
  enabled: boolean
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  const h = enabled && palette ? palette.hue : 220;
  const rawS = enabled && palette ? palette.sat : 14;
  // Give clear, tasteful chromatic presence (not washed-out transparent gray!)
  const surfaceSat = enabled && palette ? clamp(Math.round(rawS * 0.58), 14, 38) : 12;
  const accentSat = enabled && palette ? clamp(Math.round(rawS * 0.92), 36, 76) : 18;

  if (useDarkGlass) {
    // Rich wallpaper-tinted dark surfaces (substantial opacity so cards feel tangible, not hollow)
    root.style.setProperty('--zen-glass-bg', `hsla(${h}, ${surfaceSat}%, 13%, 0.74)`);
    root.style.setProperty('--zen-glass-hover', `hsla(${h}, ${surfaceSat}%, 18%, 0.84)`);
    root.style.setProperty('--zen-glass-border', `hsla(${h}, ${clamp(surfaceSat + 12, 18, 48)}%, 72%, 0.18)`);
    root.style.setProperty('--zen-glass-highlight', `hsla(${h}, ${clamp(surfaceSat + 14, 20, 52)}%, 90%, 0.14)`);
    root.style.setProperty('--zen-window-bg', `hsla(${h}, ${clamp(surfaceSat, 14, 34)}%, 10%, 0.94)`);
    root.style.setProperty('--zen-window-header', `hsla(${h}, ${clamp(surfaceSat + 4, 16, 38)}%, 14%, 0.90)`);
    root.style.setProperty('--zen-window-card', `hsla(${h}, ${clamp(surfaceSat + 4, 16, 36)}%, 17%, 0.72)`);
    root.style.setProperty('--zen-menu-bg', `hsla(${h}, ${clamp(surfaceSat, 14, 34)}%, 13%, 0.94)`);
    root.style.setProperty('--zen-input-bg', `hsla(${h}, ${surfaceSat}%, 22%, 0.55)`);
    root.style.setProperty('--zen-accent', `hsl(${h}, ${accentSat}%, 66%)`);

    // Drive core Tailwind / Shadcn design tokens dynamically
    root.style.setProperty('--background', `${h} ${clamp(surfaceSat, 14, 32)}% 9%`);
    root.style.setProperty('--foreground', `${h} 16% 96%`);
    root.style.setProperty('--card', `${h} ${clamp(surfaceSat, 14, 32)}% 13%`);
    root.style.setProperty('--card-foreground', `${h} 16% 96%`);
    root.style.setProperty('--popover', `${h} ${clamp(surfaceSat, 14, 32)}% 12%`);
    root.style.setProperty('--popover-foreground', `${h} 16% 96%`);
    root.style.setProperty('--primary', enabled && palette ? `${h} ${accentSat}% 64%` : `210 20% 96%`);
    root.style.setProperty('--primary-foreground', `${h} 28% 10%`);
    root.style.setProperty('--secondary', `${h} ${clamp(surfaceSat, 14, 30)}% 18%`);
    root.style.setProperty('--secondary-foreground', `${h} 16% 95%`);
    root.style.setProperty('--muted', `${h} ${clamp(surfaceSat, 14, 30)}% 17%`);
    root.style.setProperty('--muted-foreground', `${h} 14% 68%`);
    root.style.setProperty('--accent', `${h} ${clamp(surfaceSat + 8, 18, 38)}% 22%`);
    root.style.setProperty('--accent-foreground', `${h} 18% 96%`);
    root.style.setProperty('--border', `${h} ${clamp(surfaceSat, 14, 32)}% 23%`);
    root.style.setProperty('--input', `${h} ${clamp(surfaceSat, 14, 32)}% 24%`);
    root.style.setProperty('--ring', `${h} ${accentSat}% 64%`);
  } else {
    // Crisp, tangible wallpaper-tinted light surfaces (high legibility, clearly harmonized to wallpaper hue)
    const lightTintSat = clamp(Math.round(surfaceSat * 0.95), 14, 36);
    root.style.setProperty('--zen-glass-bg', `hsla(${h}, ${lightTintSat}%, 96%, 0.86)`);
    root.style.setProperty('--zen-glass-hover', `hsla(${h}, ${lightTintSat}%, 99%, 0.94)`);
    root.style.setProperty('--zen-glass-border', `hsla(${h}, ${clamp(lightTintSat + 10, 18, 44)}%, 30%, 0.14)`);
    root.style.setProperty('--zen-glass-highlight', `hsla(${h}, ${clamp(Math.round(lightTintSat * 0.6), 8, 22)}%, 100%, 0.88)`);
    root.style.setProperty('--zen-window-bg', `hsla(${h}, ${clamp(lightTintSat, 12, 32)}%, 95%, 0.95)`);
    root.style.setProperty('--zen-window-header', `hsla(${h}, ${clamp(lightTintSat + 4, 14, 36)}%, 92%, 0.92)`);
    root.style.setProperty('--zen-window-card', `hsla(${h}, ${clamp(Math.round(lightTintSat * 0.8), 10, 28)}%, 99%, 0.86)`);
    root.style.setProperty('--zen-menu-bg', `hsla(${h}, ${clamp(lightTintSat, 12, 30)}%, 97%, 0.95)`);
    root.style.setProperty('--zen-input-bg', `hsla(${h}, ${lightTintSat}%, 100%, 0.82)`);
    root.style.setProperty('--zen-accent', `hsl(${h}, ${accentSat}%, 40%)`);

    // Drive core Tailwind / Shadcn design tokens dynamically
    root.style.setProperty('--background', `${h} ${lightTintSat}% 95%`);
    root.style.setProperty('--foreground', `${h} 24% 12%`);
    root.style.setProperty('--card', `${h} ${clamp(Math.round(lightTintSat * 0.8), 10, 26)}% 99%`);
    root.style.setProperty('--card-foreground', `${h} 24% 12%`);
    root.style.setProperty('--popover', `${h} ${clamp(Math.round(lightTintSat * 0.85), 10, 28)}% 98%`);
    root.style.setProperty('--popover-foreground', `${h} 24% 12%`);
    root.style.setProperty('--primary', enabled && palette ? `${h} ${accentSat}% 38%` : `222 16% 12%`);
    root.style.setProperty('--primary-foreground', `${h} 20% 98%`);
    root.style.setProperty('--secondary', `${h} ${clamp(lightTintSat, 14, 34)}% 90%`);
    root.style.setProperty('--secondary-foreground', `${h} 24% 14%`);
    root.style.setProperty('--muted', `${h} ${clamp(lightTintSat, 14, 34)}% 90%`);
    root.style.setProperty('--muted-foreground', `${h} 14% 42%`);
    root.style.setProperty('--accent', `${h} ${clamp(lightTintSat + 6, 18, 40)}% 88%`);
    root.style.setProperty('--accent-foreground', `${h} 24% 12%`);
    root.style.setProperty('--border', `${h} ${clamp(lightTintSat, 14, 34)}% 83%`);
    root.style.setProperty('--input', `${h} ${clamp(lightTintSat, 14, 34)}% 84%`);
    root.style.setProperty('--ring', `${h} ${accentSat}% 42%`);
  }
}
