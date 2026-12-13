<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { PenTool } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const authStore = useAuthStore();
const previewUrl = ref('');

function loadPreview() {
  try {
    const key = authStore.isLoggedIn ? 'zl_sketchpad_v1' : 'zl_sketchpad_guest_v1';
    const raw = localStorage.getItem(key);
    previewUrl.value = raw && raw.startsWith('data:image/png;base64,') ? raw : '';
  } catch {
    previewUrl.value = '';
  }
}

function onUpdated() {
  loadPreview();
}

onMounted(() => {
  loadPreview();
  window.addEventListener('zenlink:sketchpad-saved', onUpdated);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:sketchpad-saved', onUpdated);
});
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'sketchpad')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '灵感画板' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">
        {{ previewUrl ? '点击继续编辑画布' : '随时手绘涂鸦与草图' }}
      </div>
    </div>
    <span class="size-8 rounded-full bg-orange-500/15 text-orange-500 flex items-center justify-center shrink-0">
      <PenTool class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'sketchpad')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-orange-500 to-amber-500 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '灵感画板' }}</span>
      <PenTool class="size-3.5 opacity-85" />
    </div>

    <div
      class="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden"
      style="background-image: radial-gradient(rgba(148,163,184,0.28) 1px, transparent 1px); background-size: 14px 14px"
    >
      <img
        v-if="previewUrl"
        :src="previewUrl"
        alt="手绘预览"
        class="w-full h-full object-contain p-1.5"
      />
      <div v-else class="text-center px-4">
        <div class="text-xs font-medium text-muted-foreground">轻触开启手绘草图</div>
      </div>
    </div>
  </div>
</template>
