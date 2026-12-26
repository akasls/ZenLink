<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { Image as ImageIcon, Plus } from 'lucide-vue-next';
import { imgbedApi } from '@/api';
import { useWindowCloseRefresh } from '@/composables/useWindowCloseRefresh';
import { useAuthStore } from '@/stores/auth';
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

const authStore = useAuthStore();
const siteStore = useSiteStore();
const recent = ref<any[]>([]);
const failedThumbIds = ref<Record<string | number, boolean>>({});
let hasLoaded = false;
let inFlight = false;

async function load(force = false) {
  if (!props.isLoggedIn || !authStore.isAdmin || props.size === '1x1') {
    if (!props.isLoggedIn || !authStore.isAdmin) {
      recent.value = [];
      hasLoaded = false;
    }
    return;
  }
  if ((!force && hasLoaded) || inFlight) return;
  inFlight = true;
  try {
    const { data } = await imgbedApi.getItems({ limit: 4 });
    if (!authStore.isAdmin) return;
    recent.value = (data?.items || []).slice(0, 4);
    hasLoaded = true;
  } catch {
    // Preserve last known thumbnails on transient error
  } finally {
    inFlight = false;
  }
}

function openImgbed(upload = false) {
  if (authStore.isAdmin || siteStore.publicImgbedEnabled) {
    emit('openApp', 'imgbed', upload ? { createNew: true } : undefined);
  } else {
    emit('openLogin', 'imgbed');
  }
}

onMounted(() => load(true));
watch([() => props.isLoggedIn, () => authStore.isAdmin], () => load(true));
watch(() => props.size, (sz) => {
  if (sz !== '1x1' && props.isLoggedIn && authStore.isAdmin && !hasLoaded) load(true);
});
useWindowCloseRefresh('imgbed', () => load(true));
</script>

<template>
  <div
    class="h-full flex flex-col bg-card text-foreground select-none overflow-hidden cursor-pointer"
    @click="openImgbed(false)"
  >
    <!-- Rose-Magenta iOS Photos/Imgbed Header -->
    <div
      class="zen-widget-header px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 text-white"
      style="background: linear-gradient(135deg, #f472b6 0%, #db2777 100%)"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <ImageIcon class="size-3.5 stroke-[2.2] shrink-0" />
        <span class="text-xs font-bold tracking-wide truncate">{{ config?.title || '图床管理' }}</span>
      </div>
      <button
        type="button"
        class="size-5 rounded-full bg-white/25 hover:bg-white/35 text-white flex items-center justify-center shrink-0 active:scale-90 transition-all cursor-pointer"
        title="快速上传图片"
        aria-label="快速上传图片"
        @click.stop="openImgbed(true)"
      >
        <Plus class="size-3 stroke-[2.5]" />
      </button>
    </div>

    <div class="flex-1 min-h-0 px-3 py-2.5 flex flex-col justify-center">
      <div
        v-if="(size === '2x2' || size === '4x2') && recent.length > 0"
        class="grid gap-1.5 flex-1 min-h-0"
        :class="size === '4x2' ? 'grid-cols-4' : 'grid-cols-2'"
      >
        <div
          v-for="img in recent.slice(0, 4)"
          :key="img.id"
          class="rounded-xl overflow-hidden bg-muted cursor-pointer flex items-center justify-center"
        >
          <img
            v-if="!failedThumbIds[img.id]"
            :src="img.url"
            :alt="img.filename"
            class="w-full h-full object-cover"
            loading="lazy"
            @error="failedThumbIds[img.id] = true"
          />
          <ImageIcon v-else class="size-4 text-muted-foreground/75" />
        </div>
      </div>
      <div v-else class="text-center text-[11px] text-muted-foreground cursor-pointer">
        {{ authStore.isAdmin ? `最近 ${recent.length} 张图片` : (siteStore.publicImgbedEnabled ? '公共上传已开启' : '多渠道图床托管') }}
      </div>
    </div>
  </div>
</template>
