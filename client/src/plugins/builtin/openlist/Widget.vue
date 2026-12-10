<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { HardDrive, ArrowUpRight, Folder } from 'lucide-vue-next';
import { openlistApi } from '@/api';
import { useSiteStore } from '@/stores/site';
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

const siteStore = useSiteStore();
const drives = ref<any[]>([]);
let hasLoaded = false;

async function load(force = false) {
  if (!props.isLoggedIn && !siteStore.openlistPublicEnabled) {
    drives.value = [];
    hasLoaded = false;
    return;
  }
  if (!force && hasLoaded) return;
  try {
    const { data } = await openlistApi.getDrives();
    drives.value = (data?.drives || []).slice(0, 4);
    hasLoaded = true;
  } catch {
    drives.value = [];
  }
}

function openDrive(path?: string) {
  if (props.isLoggedIn || siteStore.openlistPublicEnabled) {
    emit('openApp', 'openlist', path ? { path } : undefined);
  } else {
    emit('openLogin', 'openlist');
  }
}

onMounted(() => load(true));
watch([() => props.isLoggedIn, () => siteStore.openlistPublicEnabled], () => load(true));
</script>

<template>
  <div class="h-full flex flex-col bg-white text-zinc-900 select-none overflow-hidden">
    <!-- Sky-Blue iOS Drive Header -->
    <div
      class="px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 text-white"
      style="background: linear-gradient(135deg, #38bdf8 0%, #0284c7 100%)"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <HardDrive class="size-3.5 stroke-[2.2] shrink-0" />
        <span class="text-xs font-bold tracking-wide truncate">{{ config?.title || '云盘文件' }}</span>
      </div>
      <button
        type="button"
        class="size-5 rounded-md hover:bg-white/20 text-white/90 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
        title="进入云盘"
        @click="openDrive()"
      >
        <ArrowUpRight class="size-3.5" />
      </button>
    </div>

    <div class="flex-1 min-h-0 px-2.5 py-2 overflow-y-auto">
      <div v-if="drives.length > 0" class="space-y-0.5">
        <button
          v-for="d in drives.slice(0, size === '2x1' ? 1 : 4)"
          :key="d.id"
          type="button"
          class="w-full flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-sky-50/90 text-left transition-colors cursor-pointer border-b border-zinc-100 last:border-b-0"
          @click="openDrive(d.mount_path)"
        >
          <Folder class="size-3.5 text-sky-500 shrink-0" />
          <span class="text-xs font-medium text-zinc-800 truncate flex-1">{{ d.name }}</span>
          <span class="text-[10px] text-zinc-400 shrink-0">{{ d.driver_label || d.driver }}</span>
        </button>
      </div>
      <div v-else class="h-full flex items-center justify-center text-[11px] text-zinc-400 cursor-pointer" @click="openDrive()">
        点击进入云盘文件与分享
      </div>
    </div>
  </div>
</template>
