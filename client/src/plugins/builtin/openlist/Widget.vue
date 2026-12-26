<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { HardDrive, Folder } from 'lucide-vue-next';
import { openlistApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { useWindowCloseRefresh } from '@/composables/useWindowCloseRefresh';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
  isLoggedIn: boolean;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
  openLogin: [targetView: string];
}>();

const authStore = useAuthStore();
const siteStore = useSiteStore();
const drives = ref<any[]>([]);
let hasLoaded = false;
let inFlight = false;

async function load(force = false) {
  const canAccess = authStore.isAdmin || siteStore.openlistPublicEnabled;
  if (!canAccess || props.size === '1x1') {
    if (!canAccess) {
      drives.value = [];
      hasLoaded = false;
    }
    return;
  }
  if ((!force && hasLoaded) || inFlight) return;
  inFlight = true;
  try {
    const { data } = await openlistApi.getDrives();
    drives.value = (data?.drives || []).slice(0, 4);
    hasLoaded = true;
  } catch {
    // Preserve last known drives on transient error
  } finally {
    inFlight = false;
  }
}

function openDrive(path?: string) {
  if (authStore.isAdmin || siteStore.openlistPublicEnabled) {
    emit('openApp', 'openlist', path ? { path } : undefined);
  } else {
    emit('openLogin', 'openlist');
  }
}

onMounted(() => load(true));
watch([() => props.isLoggedIn, () => authStore.isAdmin, () => siteStore.openlistPublicEnabled], () => load(true));
watch(() => props.size, (sz) => {
  if (sz !== '1x1' && (authStore.isAdmin || siteStore.openlistPublicEnabled) && !hasLoaded) load(true);
});
useWindowCloseRefresh('openlist', () => load(true));
</script>

<template>
  <div
    class="h-full flex flex-col bg-card text-foreground select-none overflow-hidden cursor-pointer"
    @click="openDrive()"
  >
    <!-- Sky-Blue iOS Drive Header -->
    <div
      class="zen-widget-header px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 text-white"
      style="background: linear-gradient(135deg, #38bdf8 0%, #0284c7 100%)"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <HardDrive class="size-3.5 stroke-[2.2] shrink-0" />
        <span class="text-xs font-bold tracking-wide truncate">{{ config?.title || '云盘文件' }}</span>
      </div>
    </div>

    <div class="flex-1 min-h-0 px-2.5 py-2 overflow-y-auto">
      <div v-if="drives.length > 0" class="space-y-0.5">
        <button
          v-for="d in drives.slice(0, size === '2x1' ? 1 : 4)"
          :key="d.id"
          type="button"
          class="w-full flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-sky-500/10 text-left transition-colors cursor-pointer border-b border-border/50 last:border-b-0"
          @click.stop="openDrive(d.mount_path)"
        >
          <Folder class="size-3.5 text-sky-500 dark:text-sky-400 shrink-0" />
          <span class="text-xs font-medium text-foreground truncate flex-1">{{ d.name }}</span>
          <span class="text-[10px] text-muted-foreground/75 shrink-0">{{ d.driver_label || d.driver }}</span>
        </button>
      </div>
      <div v-else class="h-full flex items-center justify-center text-[11px] text-muted-foreground cursor-pointer">
        点击进入云盘文件与分享
      </div>
    </div>
  </div>
</template>
