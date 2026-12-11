<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { SquarePen, Lock, Plus } from 'lucide-vue-next';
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
  if (!props.isLoggedIn || props.size === '1x1') {
    if (!props.isLoggedIn) {
      notes.value = [];
      hasLoaded = false;
    }
    return;
  }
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
  if (sz !== '1x1' && props.isLoggedIn && !hasLoaded) load(true);
});
useWindowCloseRefresh('notes', () => load(true));
</script>

<template>
  <div
    class="h-full flex flex-col text-zinc-900 select-none cursor-pointer"
    @click="isLoggedIn ? emit('openApp', 'notes') : emit('openLogin', 'notes')"
  >
    <!-- Clean Unified iOS Card Header -->
    <div class="px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2 shrink-0 bg-white border-b border-zinc-100">
      <div class="flex items-center gap-1.5 min-w-0">
        <span
          class="size-5 rounded-[6px] flex items-center justify-center text-white shrink-0 shadow-xs"
          style="background: linear-gradient(135deg, #10b981 0%, #059669 100%)"
        >
          <SquarePen class="size-3 stroke-[2.2]" />
        </span>
        <span class="text-xs font-semibold text-zinc-800 truncate">{{ config?.title || '在线笔记' }}</span>
      </div>
      <div class="flex items-center gap-1 shrink-0" @click.stop>
        <button
          v-if="isLoggedIn"
          type="button"
          class="size-5 rounded-full bg-zinc-100 hover:bg-emerald-50 text-zinc-600 hover:text-emerald-600 flex items-center justify-center transition-colors cursor-pointer"
          title="新建笔记"
          @click="emit('openApp', 'notes', { createNew: true })"
        >
          <Plus class="size-3 stroke-[2.5]" />
        </button>
      </div>
    </div>

    <div v-if="!isLoggedIn" class="flex-1 bg-white flex flex-col items-center justify-center text-center gap-2 p-3">
      <Lock class="size-4 text-zinc-400" />
      <p class="text-[11px] text-zinc-500 m-0">登录后快速访问笔记</p>
      <button
        type="button"
        class="px-3 py-1 rounded-full text-[11px] font-medium bg-emerald-50 hover:bg-emerald-100 text-emerald-700 transition-colors cursor-pointer"
        @click.stop="emit('openLogin', 'notes')"
      >
        立即登录
      </button>
    </div>

    <div v-else class="flex-1 bg-white overflow-y-auto px-2.5 py-2 space-y-0.5 min-h-0">
      <button
        v-for="n in notes.slice(0, size === '2x1' ? 2 : 5)"
        :key="n.id"
        type="button"
        class="w-full flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-emerald-50/80 text-left transition-colors cursor-pointer border-b border-zinc-100 last:border-b-0"
        @click.stop="emit('openApp', 'notes', { noteId: n.id, note: n })"
      >
        <span class="text-xs font-medium text-zinc-800 truncate flex-1">{{ n.title || '未命名笔记' }}</span>
      </button>
      <div v-if="notes.length === 0" class="h-full flex items-center justify-center text-[11px] text-zinc-400 py-3">
        暂无笔记，点击 + 开始记录
      </div>
    </div>
  </div>
</template>
