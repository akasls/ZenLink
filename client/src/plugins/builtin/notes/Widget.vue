<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { SquarePen, Plus } from 'lucide-vue-next';
import { noteApi } from '@/api';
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

const notes = ref<any[]>([]);
let hasLoaded = false;
let inFlight = false;

async function load(force = false) {
  if (props.size === '1x1') return;
  if ((!force && hasLoaded) || inFlight) return;
  inFlight = true;
  try {
    const { data } = await noteApi.getAll({ summary: 1 });
    notes.value = (data?.notes || []).slice(0, 6);
    hasLoaded = true;
  } catch {
    // Preserve last known notes on transient error
  } finally {
    inFlight = false;
  }
}

onMounted(() => load(true));
watch(() => props.isLoggedIn, () => load(true));
watch(() => props.size, (sz) => {
  if (sz !== '1x1' && !hasLoaded) load(true);
});
useWindowCloseRefresh('notes', () => load(true));
</script>

<template>
  <div
    class="h-full flex flex-col bg-card text-foreground select-none cursor-pointer"
    @click="emit('openApp', 'notes')"
  >
    <!-- Unified Native Frosted Widget Header -->
    <div class="zen-widget-header h-9 px-3 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span
          class="size-5 rounded-md flex items-center justify-center text-white shrink-0"
          style="background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%)"
        >
          <SquarePen class="size-3 stroke-[2.2]" />
        </span>
        <span class="text-xs font-semibold text-foreground whitespace-nowrap truncate">{{ config?.title || '在线笔记' }}</span>
      </div>
      <div class="flex items-center gap-1 shrink-0" @click.stop>
        <button
          type="button"
          class="size-5.5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.14] text-foreground flex items-center justify-center transition-colors cursor-pointer"
          title="新建笔记"
          aria-label="新建笔记"
          @click="emit('openApp', 'notes', { createNew: true })"
        >
          <Plus class="size-3 stroke-[2.4]" />
        </button>
      </div>
    </div>

    <div class="flex-1 bg-card overflow-y-auto px-2.5 py-2 space-y-1 min-h-0">
      <button
        v-for="n in notes.slice(0, size === '2x1' ? 2 : 5)"
        :key="n.id"
        type="button"
        class="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl hover:bg-foreground/[0.06] text-left transition-colors cursor-pointer"
        @click.stop="emit('openApp', 'notes', { noteId: n.id, note: n })"
      >
        <span class="text-xs font-medium text-foreground truncate flex-1">{{ n.title || '未命名笔记' }}</span>
      </button>
      <div v-if="notes.length === 0" class="h-full flex items-center justify-center text-[11px] text-muted-foreground py-3">
        暂无笔记，点击 + 开始记录
      </div>
    </div>
  </div>
</template>
