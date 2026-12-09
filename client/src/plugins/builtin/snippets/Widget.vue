<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { Terminal, Copy, ArrowUpRight, Lock } from 'lucide-vue-next';
import { snippetsApi } from '@/api';
import { toast } from '@/components/ui/sonner';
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

const items = ref<any[]>([]);

async function load() {
  if (!props.isLoggedIn || props.size === '1x1') {
    items.value = [];
    return;
  }
  try {
    const { data } = await snippetsApi.getAll();
    items.value = (data?.snippets || []).slice(0, 5);
  } catch {
    items.value = [];
  }
}

function copySnippet(item: any) {
  const code = item.content || '';
  if (!code) return;
  navigator.clipboard.writeText(code).then(
    () => toast.success(`已复制「${item.title}」`),
    () => toast.error('复制失败')
  );
}

onMounted(load);
watch([() => props.isLoggedIn, () => props.size], load);
</script>

<template>
  <button
    v-if="size === '1x1'"
    type="button"
    class="w-full h-full flex flex-col items-center justify-center gap-2 text-center select-none cursor-pointer bg-transparent border-0 p-0 outline-none group"
    @click="isLoggedIn ? emit('openApp', 'snippets') : emit('openLogin', 'snippets')"
  >
    <div class="size-11 rounded-2xl bg-foreground/10 group-hover:bg-foreground/15 flex items-center justify-center transition-all group-hover:scale-105">
      <Terminal class="size-5 text-foreground/90 stroke-[1.8]" />
    </div>
    <span class="text-xs font-medium text-foreground/90 truncate max-w-full">
      {{ config?.title || '代码片段' }}
    </span>
  </button>

  <div v-else class="h-full flex flex-col justify-between">
    <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-foreground/10 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <Terminal class="size-3.5 text-foreground/75 shrink-0" />
        <span class="text-xs font-semibold text-foreground/90 truncate">{{ config?.title || '代码片段' }}</span>
      </div>
      <button
        type="button"
        class="size-6 rounded-md hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
        title="打开代码片段"
        @click="isLoggedIn ? emit('openApp', 'snippets') : emit('openLogin', 'snippets')"
      >
        <ArrowUpRight class="size-3.5" />
      </button>
    </div>

    <div v-if="!isLoggedIn" class="flex-1 flex flex-col items-center justify-center text-center gap-2 py-2">
      <Lock class="size-4 text-muted-foreground/60" />
      <p class="text-[11px] text-muted-foreground m-0">登录后快速复制常用片段</p>
    </div>

    <div v-else class="flex-1 overflow-y-auto py-1.5 space-y-1 min-h-0">
      <div
        v-for="item in items.slice(0, size === '2x1' ? 2 : 4)"
        :key="item.id"
        class="group w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md hover:bg-foreground/[0.06] transition-colors"
      >
        <button
          type="button"
          class="text-xs font-mono text-foreground/85 truncate flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
          title="在代码片段中查看"
          @click="emit('openApp', 'snippets', { query: item.title })"
        >
          {{ item.title }}
        </button>
        <button
          type="button"
          class="size-5 rounded hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center shrink-0 cursor-pointer"
          title="一键复制"
          @click.stop="copySnippet(item)"
        >
          <Copy class="size-3" />
        </button>
      </div>
      <div v-if="items.length === 0" class="h-full flex items-center justify-center text-[11px] text-muted-foreground py-3">
        暂无代码片段
      </div>
    </div>
  </div>
</template>
