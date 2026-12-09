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
const failedThumbIds = ref<Record<string | number, boolean>>({});
let hasLoaded = false;

async function load(force = false) {
  if (!props.isLoggedIn) {
    recent.value = [];
    hasLoaded = false;
    return;
  }
  if (!force && hasLoaded) return;
  try {
    const { data } = await imgbedApi.getItems({ limit: 4 });
    recent.value = (data?.items || []).slice(0, 4);
    hasLoaded = true;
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

onMounted(() => load(true));
watch(() => props.isLoggedIn, () => load(true));
</script>

<template>
  <div class="h-full flex flex-col justify-between select-none">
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
        class="aspect-square rounded-md overflow-hidden bg-foreground/[0.06] cursor-pointer flex items-center justify-center"
        @click="openImgbed"
      >
        <img
          v-if="!failedThumbIds[img.id]"
          :src="img.url"
          :alt="img.filename"
          class="w-full h-full object-cover"
          loading="lazy"
          @error="failedThumbIds[img.id] = true"
        />
        <ImageIcon v-else class="size-4 text-muted-foreground/50" />
      </div>
    </div>
  </div>
</template>
