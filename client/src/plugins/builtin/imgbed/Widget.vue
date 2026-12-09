<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { Image as ImageIcon, ArrowUpRight } from 'lucide-vue-next';
import { imgbedApi } from '@/api';
import { useSiteStore } from '@/stores/site';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
  isLoggedIn: boolean;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
  openLogin: [targetView: string];
}>();

const siteStore = useSiteStore();
const recent = ref<any[]>([]);

async function load() {
  if (!props.isLoggedIn || props.size === '1x1') {
    recent.value = [];
    return;
  }
  try {
    const { data } = await imgbedApi.getItems({ limit: 4 });
    recent.value = (data?.items || []).slice(0, 4);
  } catch {
    recent.value = [];
  }
}

function openImgbed() {
  if (props.isLoggedIn || siteStore.publicImgbedEnabled) {
    emit('openApp', 'imgbed');
  } else {
    emit('openLogin', 'imgbed');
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
    @click="openImgbed"
  >
    <div class="size-11 rounded-2xl bg-foreground/10 group-hover:bg-foreground/15 flex items-center justify-center transition-all group-hover:scale-105">
      <ImageIcon class="size-5 text-foreground/90 stroke-[1.8]" />
    </div>
    <span class="text-xs font-medium text-foreground/90 truncate max-w-full">
      {{ config?.title || '图床管理' }}
    </span>
  </button>

  <div v-else class="h-full flex flex-col justify-between select-none">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <div class="size-7 rounded-lg bg-foreground/10 flex items-center justify-center shrink-0">
          <ImageIcon class="size-4 text-foreground/85" />
        </div>
        <div class="min-w-0">
          <div class="text-xs font-semibold text-foreground/95 truncate">{{ config?.title || '图床管理' }}</div>
          <div class="text-[11px] text-muted-foreground truncate">
            {{ isLoggedIn ? `最近 ${recent.length} 张图片` : (siteStore.publicImgbedEnabled ? '公共上传已开启' : '多渠道图床托管') }}
          </div>
        </div>
      </div>
      <button
        type="button"
        class="px-2.5 py-1 rounded-md bg-foreground/10 hover:bg-foreground/15 text-foreground text-[11px] font-medium transition-colors inline-flex items-center gap-1 shrink-0 cursor-pointer"
        @click="openImgbed"
      >
        <span>打开</span>
        <ArrowUpRight class="size-3" />
      </button>
    </div>

    <div v-if="size === '2x2' && recent.length > 0" class="grid grid-cols-4 gap-1.5 mt-3 flex-1 items-center">
      <div
        v-for="img in recent"
        :key="img.id"
        class="aspect-square rounded-md overflow-hidden bg-foreground/[0.06] cursor-pointer"
        @click="openImgbed"
      >
        <img :src="img.url" :alt="img.filename" class="w-full h-full object-cover" loading="lazy" />
      </div>
    </div>
  </div>
</template>
