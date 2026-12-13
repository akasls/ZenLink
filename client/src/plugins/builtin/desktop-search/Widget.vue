<script setup lang="ts">
import { watch } from 'vue';
import DesktopSearch from '@/components/desktop/DesktopSearch.vue';
import { useWallpaperStore, type SearchStyle, type SearchWidth } from '@/stores/wallpaper';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
  searchQuery?: string;
}>();

const emit = defineEmits<{
  'update:searchQuery': [val: string];
  openCommandPalette: [];
  openApp: [viewId: string];
}>();

const wallpaperStore = useWallpaperStore();

watch(
  () => [props.config?.searchStyle, props.config?.searchWidth],
  ([st, wd]) => {
    const patch: Partial<{ searchStyle: SearchStyle; searchWidth: SearchWidth }> = {};
    if (st && ['pill', 'rounded', 'minimal'].includes(st) && st !== wallpaperStore.config.searchStyle) {
      patch.searchStyle = st;
    }
    if (wd && ['compact', 'normal', 'wide'].includes(wd) && wd !== wallpaperStore.config.searchWidth) {
      patch.searchWidth = wd;
    }
    if (Object.keys(patch).length > 0) {
      wallpaperStore.updateConfig(patch, false);
    }
  },
  { immediate: true }
);
</script>

<template>
  <div class="w-full h-full flex items-center justify-center" :class="size === 'full' ? 'py-0.5 pointer-events-none' : ''">
    <DesktopSearch
      :model-value="searchQuery || ''"
      :borderless="Boolean(config?.borderless)"
      class="pointer-events-auto"
      :class="size !== 'full' ? '!max-w-full' : ''"
      @update:model-value="(v) => emit('update:searchQuery', v)"
      @open-command-palette="emit('openCommandPalette')"
      @open-settings="emit('openApp', 'desktop-search')"
    />
  </div>
</template>
