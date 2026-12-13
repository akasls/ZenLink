<script setup lang="ts">
import { computed } from 'vue';
import { FileCode2 } from 'lucide-vue-next';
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

const recentDocs = computed(() => {
  try {
    const key = authStore.isLoggedIn ? 'zl_md_docs_v1' : 'zl_md_docs_guest_v1';
    const raw = localStorage.getItem(key);
    if (!raw) return [{ id: '1', title: '欢迎使用 Markdown 工坊', updatedAt: '本地实时渲染' }];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.length > 0 ? arr.slice(0, 3) : [];
  } catch {
    return [];
  }
});
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'markdown-studio')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || 'Markdown 工坊' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">
        {{ recentDocs[0]?.title || '双栏实时渲染与导出' }}
      </div>
    </div>
    <span class="size-8 rounded-full bg-slate-500/15 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
      <FileCode2 class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'markdown-studio')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-slate-700 to-slate-900 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || 'Markdown 工坊' }}</span>
      <span class="text-[10px] font-mono text-white/75">.md</span>
    </div>
    <div class="flex-1 p-2.5 flex flex-col justify-around gap-1 overflow-hidden">
      <div
        v-for="doc in recentDocs"
        :key="doc.id"
        class="rounded-xl bg-muted/45 px-3 py-2 flex items-center justify-between gap-2"
      >
        <span class="text-xs font-medium truncate">{{ doc.title }}</span>
        <span class="text-[10px] text-muted-foreground shrink-0">MD</span>
      </div>
    </div>
  </div>
</template>
