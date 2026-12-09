<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { SquarePen, ArrowUpRight, FileText, Lock, Plus } from 'lucide-vue-next';
import { noteApi } from '@/api';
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

async function load(force = false) {
  if (!props.isLoggedIn) {
    notes.value = [];
    hasLoaded = false;
    return;
  }
  if (!force && hasLoaded) return;
  try {
    const { data } = await noteApi.getAll();
    notes.value = (data?.notes || []).slice(0, 6);
    hasLoaded = true;
  } catch {
    notes.value = [];
  }
}

onMounted(() => load(true));
watch(() => props.isLoggedIn, () => load(true));
</script>

<template>
  <div class="h-full flex flex-col justify-between">
    <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-foreground/10 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <SquarePen class="size-3.5 text-foreground/75 shrink-0" />
        <span class="text-xs font-semibold text-foreground/90 truncate">{{ config?.title || '最近笔记' }}</span>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button
          v-if="isLoggedIn"
          type="button"
          class="size-5 rounded-full bg-primary hover:opacity-90 text-primary-foreground flex items-center justify-center transition-opacity cursor-pointer"
          title="新建笔记"
          @click="emit('openApp', 'notes', { createNew: true })"
        >
          <Plus class="size-3 stroke-[2.4]" />
        </button>
        <button
          type="button"
          class="size-6 rounded-md hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
          title="打开在线笔记"
          @click="isLoggedIn ? emit('openApp', 'notes') : emit('openLogin', 'notes')"
        >
          <ArrowUpRight class="size-3.5" />
        </button>
      </div>
    </div>

    <div v-if="!isLoggedIn" class="flex-1 flex flex-col items-center justify-center text-center gap-2 py-2">
      <Lock class="size-4 text-muted-foreground/60" />
      <p class="text-[11px] text-muted-foreground m-0">登录后快速访问笔记</p>
      <button
        type="button"
        class="px-2.5 py-1 rounded-md text-[11px] font-medium bg-foreground/10 hover:bg-foreground/15 text-foreground transition-colors cursor-pointer"
        @click="emit('openLogin', 'notes')"
      >
        立即登录
      </button>
    </div>

    <div v-else class="flex-1 overflow-y-auto py-1.5 space-y-1 min-h-0">
      <button
        v-for="n in notes.slice(0, size === '2x1' ? 2 : 5)"
        :key="n.id"
        type="button"
        class="w-full flex items-center gap-2 px-1.5 py-1.5 rounded-md hover:bg-foreground/[0.06] text-left transition-colors cursor-pointer"
        @click="emit('openApp', 'notes', { noteId: n.id, note: n })"
      >
        <FileText class="size-3.5 text-muted-foreground shrink-0" />
        <span class="text-xs text-foreground/85 truncate flex-1">{{ n.title || '未命名笔记' }}</span>
      </button>
      <div v-if="notes.length === 0" class="h-full flex items-center justify-center text-[11px] text-muted-foreground py-3">
        暂无笔记，点击右上角开始记录
      </div>
    </div>
  </div>
</template>
