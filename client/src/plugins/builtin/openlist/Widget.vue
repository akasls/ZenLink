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

async function load() {
  if (props.size === '1x1' || (!props.isLoggedIn && !siteStore.openlistPublicEnabled)) {
    drives.value = [];
    return;
  }
  try {
    const { data } = await openlistApi.getDrives();
    drives.value = (data?.drives || []).slice(0, 4);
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

onMounted(load);
watch([() => props.isLoggedIn, () => props.size], load);
</script>

<template>
  <button
    v-if="size === '1x1'"
    type="button"
    class="w-full h-full flex flex-col items-center justify-center gap-2 text-center select-none cursor-pointer bg-transparent border-0 p-0 outline-none group"
    @click="openDrive()"
  >
    <div class="size-11 rounded-2xl bg-foreground/10 group-hover:bg-foreground/15 flex items-center justify-center transition-all group-hover:scale-105">
      <HardDrive class="size-5 text-foreground/90 stroke-[1.8]" />
    </div>
    <span class="text-xs font-medium text-foreground/90 truncate max-w-full">
      {{ config?.title || '云盘文件' }}
    </span>
  </button>

  <div v-else class="h-full flex flex-col justify-between select-none">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <div class="size-7 rounded-lg bg-foreground/10 flex items-center justify-center shrink-0">
          <HardDrive class="size-4 text-foreground/85" />
        </div>
        <div class="min-w-0">
          <div class="text-xs font-semibold text-foreground/95 truncate">{{ config?.title || '云盘文件' }}</div>
          <div class="text-[11px] text-muted-foreground truncate">
            {{ drives.length > 0 ? `${drives.length} 个已挂载目录` : '文件浏览与分享' }}
          </div>
        </div>
      </div>
      <button
        type="button"
        class="px-2.5 py-1 rounded-md bg-foreground/10 hover:bg-foreground/15 text-foreground text-[11px] font-medium transition-colors inline-flex items-center gap-1 shrink-0 cursor-pointer"
        @click="openDrive()"
      >
        <span>进入</span>
        <ArrowUpRight class="size-3" />
      </button>
    </div>

    <div v-if="size === '2x2' && drives.length > 0" class="space-y-1 mt-2.5 flex-1 overflow-y-auto">
      <button
        v-for="d in drives"
        :key="d.id"
        type="button"
        class="w-full flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-foreground/[0.06] text-left transition-colors cursor-pointer"
        @click="openDrive(d.mount_path)"
      >
        <Folder class="size-3.5 text-muted-foreground shrink-0" />
        <span class="text-xs text-foreground/85 truncate flex-1">{{ d.name }}</span>
        <span class="text-[10px] text-muted-foreground shrink-0">{{ d.driver_label || d.driver }}</span>
      </button>
    </div>
  </div>
</template>
