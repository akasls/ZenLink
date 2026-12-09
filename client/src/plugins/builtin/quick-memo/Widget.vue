<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { StickyNote, Plus, ArrowUpRight } from 'lucide-vue-next';
import { useMemoStore } from '@/stores/memos';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
}>();

const memoStore = useMemoStore();

onMounted(() => {
  if (props.config?.content) {
    memoStore.migrateLegacyText(props.config.content);
  }
});

const visibleMemos = computed(() => {
  const limit = props.size === '2x1' ? 2 : props.size === '4x2' ? 6 : 4;
  return memoStore.memos.slice(0, limit);
});

function openMemoItem(memoId: string) {
  emit('openApp', 'memo', { memoId });
}

function createAndOpen() {
  emit('openApp', 'memo', { createNew: true });
}
</script>

<template>
  <div class="h-full flex flex-col justify-between select-none">
    <!-- Header -->
    <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-foreground/10 shrink-0">
      <button
        type="button"
        class="flex items-center gap-1.5 min-w-0 bg-transparent border-0 p-0 cursor-pointer text-left"
        @click="emit('openApp', 'memo')"
      >
        <span
          class="size-4 rounded-[5px] flex items-center justify-center text-white shrink-0"
          style="background: linear-gradient(155deg, #fbbf24 0%, #f59e0b 100%)"
        >
          <StickyNote class="size-2.5 stroke-[2.2]" />
        </span>
        <span class="text-xs font-semibold text-foreground/90 truncate">
          {{ config?.title || '备忘录' }}
        </span>
        <span class="text-[10px] font-mono text-muted-foreground">{{ memoStore.memos.length }}</span>
      </button>

      <div class="flex items-center gap-1 shrink-0">
        <button
          type="button"
          class="size-5 rounded-full bg-primary hover:opacity-90 text-primary-foreground flex items-center justify-center transition-opacity cursor-pointer"
          title="新建备忘录"
          @click.stop="createAndOpen"
        >
          <Plus class="size-3 stroke-[2.5]" />
        </button>
        <button
          type="button"
          class="size-5 rounded-md hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
          title="展开备忘录"
          @click.stop="emit('openApp', 'memo')"
        >
          <ArrowUpRight class="size-3.5" />
        </button>
      </div>
    </div>

    <!-- Multi-Memo List (Clicking any item jumps directly to that memo!) -->
    <div class="flex-1 overflow-y-auto py-1.5 space-y-1 min-h-0">
      <button
        v-for="m in visibleMemos"
        :key="m.id"
        type="button"
        class="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-foreground/[0.06] text-left transition-colors cursor-pointer"
        @click="openMemoItem(m.id)"
      >
        <div class="min-w-0 flex-1">
          <div class="text-xs font-medium text-foreground/90 truncate">
            {{ m.title.trim() || '无标题备忘录' }}
          </div>
          <div v-if="size !== '2x1' && m.content.trim()" class="text-[11px] text-muted-foreground/80 truncate mt-0.5">
            {{ m.content.trim().replace(/\s+/g, ' ') }}
          </div>
        </div>
        <span class="text-[10px] text-muted-foreground/70 tabular-nums shrink-0">
          {{ m.updatedAt.slice(5, 10) }}
        </span>
      </button>

      <div
        v-if="visibleMemos.length === 0"
        class="h-full flex items-center justify-center text-[11px] text-muted-foreground py-2"
      >
        点击 + 新建第一条备忘录
      </div>
    </div>
  </div>
</template>
