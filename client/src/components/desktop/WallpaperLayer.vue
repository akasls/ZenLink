<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { useWallpaperStore } from '@/stores/wallpaper';

const wallpaperStore = useWallpaperStore();
const imageFailed = ref(false);
const imageLoaded = ref(false);
const prevImageUrl = ref('');
const imgRef = ref<HTMLImageElement | null>(null);
let clearPrevTimer: ReturnType<typeof setTimeout> | null = null;

const imageUrl = computed(() => wallpaperStore.activeImageUrl);

function syncIfAlreadyComplete() {
  const el = imgRef.value;
  if (el && el.complete && el.naturalWidth > 0) {
    onImageLoad();
  }
}

watch(imageUrl, (nextUrl, oldUrl) => {
  if (oldUrl && oldUrl !== nextUrl && imageLoaded.value && !imageFailed.value) {
    prevImageUrl.value = oldUrl;
  }
  if (clearPrevTimer) {
    clearTimeout(clearPrevTimer);
    clearPrevTimer = null;
  }
  imageFailed.value = false;
  imageLoaded.value = false;
  nextTick(syncIfAlreadyComplete);
});

onMounted(() => {
  nextTick(syncIfAlreadyComplete);
});

onUnmounted(() => {
  if (clearPrevTimer) {
    clearTimeout(clearPrevTimer);
    clearPrevTimer = null;
  }
});

const useImage = computed(() => Boolean(imageUrl.value) && !imageFailed.value);

const backdropStyle = computed(() => {
  const cfg = wallpaperStore.config;
  if (cfg.mode === 'solid') {
    return { background: cfg.solidColor };
  }
  return { background: wallpaperStore.activePreset.background };
});

const imageStyle = computed(() => {
  const blur = wallpaperStore.config.blur;
  return {
    filter: blur > 0 ? `blur(${blur}px)` : 'none',
    transform: blur > 0 ? 'scale(1.05)' : 'scale(1)',
    opacity: imageLoaded.value ? 1 : 0,
  };
});

const overlayStyle = computed(() => {
  const opacity = wallpaperStore.config.overlayOpacity / 100;
  if (wallpaperStore.isLightWallpaper) {
    return {
      backgroundColor: `rgba(255, 255, 255, ${Math.min(0.28, opacity * 0.25)})`,
    };
  }
  return {
    backgroundColor: `rgba(8, 10, 14, ${opacity})`,
  };
});

function onImageLoad() {
  const el = imgRef.value;
  if (imageLoaded.value || !el || el.naturalWidth === 0) return;
  imageLoaded.value = true;
  wallpaperStore.applyImageAdaptivePalette(el);
  if (prevImageUrl.value) {
    if (clearPrevTimer) clearTimeout(clearPrevTimer);
    clearPrevTimer = setTimeout(() => {
      prevImageUrl.value = '';
      clearPrevTimer = null;
    }, 750);
  }
}

function onImageError() {
  imageFailed.value = true;
  imageLoaded.value = false;
  prevImageUrl.value = '';
  wallpaperStore.clearExtractedPalette();
}
</script>

<template>
  <div class="fixed inset-0 z-0 overflow-hidden pointer-events-none select-none" aria-hidden="true">
    <!-- Preset / Solid Base Layer -->
    <div
      class="absolute inset-0 transition-[background] duration-700 ease-out"
      :style="backdropStyle"
    />

    <!-- Previous Wallpaper Layer for Seamless Zero-Flash Crossfade -->
    <img
      v-if="prevImageUrl"
      :src="prevImageUrl"
      alt=""
      decoding="async"
      class="absolute inset-0 w-full h-full object-cover object-center"
      :style="{
        filter: wallpaperStore.config.blur > 0 ? `blur(${wallpaperStore.config.blur}px)` : 'none',
        transform: wallpaperStore.config.blur > 0 ? 'scale(1.05)' : 'scale(1)',
      }"
    />

    <!-- Bing / Custom / Uploaded Image Wallpaper (Smooth Fade-In) -->
    <img
      v-if="useImage"
      ref="imgRef"
      :src="imageUrl"
      alt=""
      crossorigin="anonymous"
      decoding="async"
      fetchpriority="high"
      class="absolute inset-0 w-full h-full object-cover object-center transition-[filter,transform,opacity] duration-700 ease-out"
      :style="imageStyle"
      @load="onImageLoad"
      @error="onImageError"
    />

    <!-- Dimming Scrim -->
    <div
      class="absolute inset-0 transition-colors duration-500"
      :style="overlayStyle"
    />

    <!-- Subtle Top & Bottom Airy Vignette for Legibility on Complex Photos -->
    <div
      class="absolute inset-0 transition-opacity duration-500"
      :style="
        wallpaperStore.isLightWallpaper
          ? {
              background:
                'linear-gradient(180deg, rgba(255,255,255,0.22) 0%, transparent 14%, transparent 86%, rgba(15,23,42,0.06) 100%)',
            }
          : {
              background:
                'radial-gradient(ellipse at 50% 30%, transparent 45%, rgba(0, 0, 0, 0.30) 100%), linear-gradient(180deg, rgba(0,0,0,0.24) 0%, transparent 16%, transparent 85%, rgba(0,0,0,0.22) 100%)',
            }
      "
    />
  </div>
</template>
