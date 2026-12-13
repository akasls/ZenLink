<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { ListTree } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

interface OutlineItem {
  id: string;
  text: string;
  level: number;
  done: boolean;
}

const authStore = useAuthStore();
const preview = ref<OutlineItem[]>([]);

function load() {
  try {
    const key = authStore.isLoggedIn ? 'zl_outliner_v1' : 'zl_outliner_guest_v1';
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.length > 0) {
      preview.value = parsed.slice(0, 4);
      return;
    }
  } catch {}
  preview.value = [
    { id: '1', text: '本周核心规划', level: 0, done: false },
    { id: '2', text: '梳理产品体验细节', level: 1, done: false },
    { id: '3', text: 'Tab 缩进 / Shift+Tab 反缩进', level: 1, done: true },
  ];
}

onMounted(() => {
  load();
  window.addEventListener('zenlink:outliner-updated', load);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:outliner-updated', load);
});
</script>

<template>
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'outliner')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '大纲笔记' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">{{ preview[0]?.text || '层级大纲思维树' }}</div>
    </div>
    <span class="size-8 rounded-full bg-indigo-500/15 text-indigo-500 flex items-center justify-center shrink-0">
      <ListTree class="size-4" />
    </span>
  </div>

  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'outliner')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-indigo-500 to-blue-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '大纲笔记' }}</span>
      <ListTree class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3 flex flex-col justify-around gap-1 overflow-hidden">
      <div
        v-for="item in preview"
        :key="item.id"
        class="flex items-center gap-1.5 text-xs truncate"
        :style="{ paddingLeft: `${Math.min(3, item.level) * 12}px` }"
      >
        <span class="size-1.5 rounded-full bg-indigo-500 shrink-0" />
        <span class="truncate" :class="item.done ? 'line-through opacity-50' : ''">{{ item.text }}</span>
      </div>
    </div>
  </div>
</template>
