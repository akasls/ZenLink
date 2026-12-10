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
  <div class="h-full flex flex-col bg-white text-zinc-900 select-none overflow-hidden">
    <!-- Iconic iOS Notes Warm Amber Header -->
    <div
      class="px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 text-white"
      style="background: linear-gradient(135deg, #f59e0b 0%, #fbbf24 100%)"
    >
      <button
        type="button"
        class="flex items-center gap-1.5 min-w-0 bg-transparent border-0 p-0 cursor-pointer text-left text-white"
        @click="emit('openApp', 'memo')"
      >
        <StickyNote class="size-3.5 stroke-[2.2] shrink-0" />
        <span class="text-xs font-bold tracking-wide truncate">
          {{ config?.title || '备忘录' }}
        </span>
        <span class="text-[10px] font-mono bg-white/25 px-1.5 py-0.5 rounded-full leading-none">
          {{ memoStore.memos.length }}
        </span>
      </button>

      <div class="flex items-center gap-1 shrink-0">
        <button
          type="button"
          class="size-5 rounded-full bg-white/25 hover:bg-white/35 text-white flex items-center justify-center transition-colors cursor-pointer"
          title="新建备忘录"
          @click.stop="createAndOpen"
        >
          <Plus class="size-3 stroke-[2.6]" />
        </button>
        <button
          type="button"
          class="size-5 rounded-md hover:bg-white/20 text-white/90 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          title="展开备忘录"
          @click.stop="emit('openApp', 'memo')"
        >
          <ArrowUpRight class="size-3.5" />
        </button>
      </div>
    </div>

    <!-- Crisp Paper Body: Multi-Memo List -->
    <div class="flex-1 overflow-y-auto px-2.5 py-2 space-y-1 min-h-0">
      <button
        v-for="m in visibleMemos"
        :key="m.id"
        type="button"
        class="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl hover:bg-amber-50/90 text-left transition-colors cursor-pointer border-b border-zinc-100 last:border-b-0"
        @click="openMemoItem(m.id)"
      >
        <div class="min-w-0 flex-1">
          <div class="text-xs font-semibold text-zinc-800 truncate">
            {{ m.title.trim() || '无标题备忘录' }}
          </div>
          <div v-if="size !== '2x1' && m.content.trim()" class="text-[11px] text-zinc-500 truncate mt-0.5">
            {{ m.content.trim().replace(/\s+/g, ' ') }}
          </div>
        </div>
        <span class="text-[10px] text-zinc-400 tabular-nums shrink-0">
          {{ m.updatedAt.slice(5, 10) }}
        </span>
      </button>

      <div
        v-if="visibleMemos.length === 0"
        class="h-full flex items-center justify-center text-[11px] text-zinc-400 py-2"
      >
        点击 + 新建第一条备忘录
      </div>
    </div>
  </div>
</template>
