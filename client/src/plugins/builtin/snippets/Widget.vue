<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { Terminal, Copy, Lock } from 'lucide-vue-next';
import { snippetsApi } from '@/api';
import { useWindowCloseRefresh } from '@/composables/useWindowCloseRefresh';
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
let hasLoaded = false;
let inFlight = false;

async function load(force = false) {
  if (!props.isLoggedIn || props.size === '1x1') {
    if (!props.isLoggedIn) {
      items.value = [];
      hasLoaded = false;
    }
    return;
  }
  if ((!force && hasLoaded) || inFlight) return;
  inFlight = true;
  try {
    const { data } = await snippetsApi.getAll();
    items.value = (data?.snippets || []).slice(0, 5);
    hasLoaded = true;
  } catch {
    // Preserve last known snippets on transient error
  } finally {
    inFlight = false;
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

onMounted(() => load(true));
watch(() => props.isLoggedIn, () => load(true));
watch(() => props.size, (sz) => {
  if (sz !== '1x1' && props.isLoggedIn && !hasLoaded) load(true);
});
useWindowCloseRefresh('snippets', () => load(true));
</script>

<template>
  <div
    class="h-full flex flex-col bg-card text-foreground select-none cursor-pointer"
    @click="isLoggedIn ? emit('openApp', 'snippets') : emit('openLogin', 'snippets')"
  >
    <!-- Clean Unified iOS Card Header -->
    <div class="zen-widget-header px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2 shrink-0 bg-card border-b border-border/60">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-[6px] bg-zinc-800 dark:bg-zinc-700 text-emerald-400 flex items-center justify-center shrink-0 shadow-xs">
          <Terminal class="size-3 stroke-[2.2]" />
        </span>
        <span class="text-xs font-semibold text-foreground truncate">{{ config?.title || '代码片段' }}</span>
      </div>
    </div>

    <div v-if="!isLoggedIn" class="flex-1 bg-card flex flex-col items-center justify-center text-center gap-2 p-3">
      <Lock class="size-4 text-muted-foreground/75" />
      <p class="text-[11px] text-muted-foreground m-0">登录后快速复制常用片段</p>
    </div>

    <div v-else class="flex-1 bg-card overflow-y-auto px-2.5 py-2 space-y-1 min-h-0">
      <div
        v-for="item in items.slice(0, size === '2x1' ? 2 : 4)"
        :key="item.id"
        class="group w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg bg-muted/60 hover:bg-muted transition-colors"
      >
        <button
          type="button"
          class="text-xs font-mono text-foreground/90 truncate flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
          title="在代码片段中查看"
          @click.stop="emit('openApp', 'snippets', { query: item.title })"
        >
          $ {{ item.title }}
        </button>
        <button
          type="button"
          class="size-5 rounded hover:bg-background/70 text-muted-foreground hover:text-foreground flex items-center justify-center shrink-0 cursor-pointer"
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
