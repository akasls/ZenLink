<script lang="ts">
// Module-level shared 8x8 offscreen canvas & bounded LRU cache (1 canvas shared across all 600+ bookmark icons!)
let sharedProbeCanvas: HTMLCanvasElement | null = null;
let sharedProbeCtx: CanvasRenderingContext2D | null = null;
const placeholderProbeCache = new Map<string, boolean>();
const MAX_PROBE_CACHE = 1024;
const FAILED_FAVICON_STORAGE_KEY = 'zl_failed_favicons_v1';
const MAX_FAILED_FAVICON_CACHE = 512;

function loadFailedFavicons(): Set<string> {
  const set = new Set<string>();
  if (typeof sessionStorage === 'undefined') return set;
  try {
    const raw = sessionStorage.getItem(FAILED_FAVICON_STORAGE_KEY);
    if (!raw) return set;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item) set.add(item);
        if (set.size >= MAX_FAILED_FAVICON_CACHE) break;
      }
    }
  } catch {}
  return set;
}

const failedFaviconCache = loadFailedFavicons();

function markFaviconFailed(src: string) {
  if (!src) return;
  if (failedFaviconCache.has(src)) return;
  if (failedFaviconCache.size >= MAX_FAILED_FAVICON_CACHE) {
    const oldest = failedFaviconCache.values().next().value;
    if (oldest !== undefined) failedFaviconCache.delete(oldest);
  }
  failedFaviconCache.add(src);
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(FAILED_FAVICON_STORAGE_KEY, JSON.stringify(Array.from(failedFaviconCache)));
    } catch {}
  }
}

function getProbeCtx(): CanvasRenderingContext2D | null {
  if (sharedProbeCtx) return sharedProbeCtx;
  if (typeof document === 'undefined') return null;
  sharedProbeCanvas = document.createElement('canvas');
  sharedProbeCanvas.width = 8;
  sharedProbeCanvas.height = 8;
  sharedProbeCtx = sharedProbeCanvas.getContext('2d', { willReadFrequently: true });
  return sharedProbeCtx;
}

function isGrayPlaceholderIcon(img: HTMLImageElement, cacheKey: string): boolean {
  const hit = placeholderProbeCache.get(cacheKey);
  if (hit !== undefined) return hit;

  let result = false;
  try {
    const ctx = getProbeCtx();
    if (ctx) {
      ctx.clearRect(0, 0, 8, 8);
      ctx.drawImage(img, 0, 0, 8, 8);
      const data = ctx.getImageData(0, 0, 8, 8).data;
      const corners = [
        (1 * 8 + 1) * 4,
        (1 * 8 + 6) * 4,
        (6 * 8 + 1) * 4,
        (6 * 8 + 6) * 4,
      ];
      let cornersGray = true;
      for (const idx of corners) {
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a < 230 || r < 210 || r > 246 || Math.abs(r - g) > 8 || Math.abs(g - b) > 8) {
          cornersGray = false;
          break;
        }
      }
      if (cornersGray) {
        let allGray = true;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 40) continue;
          if (Math.abs(data[i] - data[i + 1]) > 10 || Math.abs(data[i + 1] - data[i + 2]) > 10) {
            allGray = false;
            break;
          }
        }
        result = allGray;
      }
    }
  } catch {
    result = false;
  }

  if (placeholderProbeCache.size >= MAX_PROBE_CACHE) {
    const oldest = placeholderProbeCache.keys().next().value;
    if (oldest !== undefined) placeholderProbeCache.delete(oldest);
  }
  placeholderProbeCache.set(cacheKey, result);
  return result;
}
</script>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { IOS_GRADIENTS, getAvatarGradient, getMonogram, parseMonogramFavicon } from '@/utils/avatar';
import type { Bookmark } from '@/types/bookmark';

const props = withDefaults(
  defineProps<{
    bookmark: Pick<Bookmark, 'id' | 'title' | 'url' | 'favicon'>;
    size?: 'md' | 'sm';
  }>(),
  {
    size: 'md',
  }
);

const imgFailed = ref(false);

watch(
  () => [props.bookmark.id, props.bookmark.favicon, props.bookmark.url],
  () => {
    imgFailed.value = false;
  }
);

const parsedMonogram = computed(() => parseMonogramFavicon(props.bookmark.favicon));

function appendStrictParam(apiPath: string): string {
  if (apiPath.includes('strict=')) return apiPath;
  return apiPath.includes('?') ? `${apiPath}&strict=1` : `${apiPath}?strict=1`;
}

const faviconSrc = computed(() => {
  if (parsedMonogram.value) return '';
  const fav = (props.bookmark.favicon || '').trim();
  if (fav) {
    if (fav.startsWith('/api/favicon')) {
      return appendStrictParam(fav);
    }
    if (
      fav.startsWith('/api/') ||
      /^data:image\/(png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon);base64,/i.test(fav)
    ) {
      return fav;
    }
  }
  const params = new URLSearchParams();
  if (props.bookmark.url) params.set('url', props.bookmark.url);
  if (fav && /^https?:\/\//i.test(fav)) params.set('icon', fav);
  if (props.bookmark.title) params.set('title', props.bookmark.title);
  params.set('strict', '1');
  return `/api/favicon?${params.toString()}`;
});

const showFavicon = computed(() => {
  if (parsedMonogram.value || !faviconSrc.value || imgFailed.value) return false;
  if (failedFaviconCache.has(faviconSrc.value)) return false;
  return placeholderProbeCache.get(faviconSrc.value) !== true;
});

const gradientStyle = computed(() => {
  const customIdx = parsedMonogram.value?.gradientIndex;
  const [from, to] =
    customIdx != null
      ? IOS_GRADIENTS[customIdx]
      : getAvatarGradient(props.bookmark.title || props.bookmark.url || String(props.bookmark.id));
  return {
    background: `linear-gradient(145deg, ${from} 0%, ${to} 100%)`,
  };
});

const monogram = computed(
  () => parsedMonogram.value?.text || getMonogram(props.bookmark.title, props.bookmark.url)
);

function onImgError() {
  imgFailed.value = true;
  markFaviconFailed(faviconSrc.value);
}

function onImgLoad(e: Event) {
  const img = e.target as HTMLImageElement | null;
  if (!img || img.naturalWidth < 16 || img.naturalHeight < 16 || isGrayPlaceholderIcon(img, faviconSrc.value)) {
    onImgError();
  }
}
</script>

<template>
  <!-- Unified iOS Squircle Tile (56px/60px on desktop grid, 44px in dialog preview) -->
  <div
    class="relative flex items-center justify-center overflow-hidden select-none transition-all duration-200 ease-out"
    :class="[
      size === 'sm'
        ? 'size-11 rounded-[12px]'
        : 'size-[3.5rem] sm:size-[3.75rem] rounded-[16px] group-hover:-translate-y-1 group-hover:scale-[1.03] group-active:scale-95',
      showFavicon
        ? 'bg-gradient-to-b from-white to-[#f2f4f8] shadow-[0_8px_20px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.95)] group-hover:shadow-[0_12px_26px_rgba(0,0,0,0.3),0_0_0_1px_rgba(255,255,255,0.45)] ring-1 ring-black/[0.06]'
        : 'text-white shadow-[0_8px_20px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.38)] group-hover:shadow-[0_12px_26px_rgba(0,0,0,0.34),0_0_0_1px_rgba(255,255,255,0.32)]',
    ]"
    :style="showFavicon ? undefined : gradientStyle"
  >
    <img
      v-if="showFavicon"
      :src="faviconSrc"
      :alt="bookmark.title"
      class="object-contain rounded-[8px]"
      :class="size === 'sm' ? 'size-6' : 'size-8 sm:size-9'"
      loading="lazy"
      decoding="async"
      @load="onImgLoad"
      @error="onImgError"
    />
    <span
      v-else
      class="font-bold tracking-tight leading-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.2)]"
      :class="
        size === 'sm'
          ? monogram.length > 1
            ? 'text-sm'
            : 'text-base'
          : monogram.length > 1
            ? 'text-[19px] sm:text-[21px]'
            : 'text-[22px] sm:text-[24px]'
      "
    >
      {{ monogram }}
    </span>
  </div>
</template>
