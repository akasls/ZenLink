<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { Clipboard, Copy, ArrowUpRight, Lock } from 'lucide-vue-next';
import { clipboardApi } from '@/api';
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

async function load(force = false) {
  if (!props.isLoggedIn) {
    items.value = [];
    hasLoaded = false;
    return;
  }
  if (!force && hasLoaded) return;
  try {
    const { data } = await clipboardApi.getAll({ type: 'all' });
    items.value = (data?.items || []).slice(0, 5);
    hasLoaded = true;
  } catch {
    items.value = [];
  }
}

function copyText(item: any) {
  const txt = item.content || item.title || '';
  if (!txt) return;
  navigator.clipboard.writeText(txt).then(
    () => toast.success('已复制到剪贴板'),
    () => toast.error('复制失败')
  );
}

onMounted(() => load(true));
watch(() => props.isLoggedIn, () => load(true));
</script>

<template>
  <div class="h-full flex flex-col justify-between min-h-0">
    <div
      class="flex items-center justify-between gap-2 border-b border-foreground/10 shrink-0"
      :class="size === '2x1' ? 'pb-1' : 'pb-1.5'"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <Clipboard class="size-3.5 text-foreground/75 shrink-0" />
        <span class="text-xs font-semibold text-foreground/90 truncate">{{ config?.title || '云剪贴板' }}</span>
      </div>
      <button
        type="button"
        class="size-5 rounded-md hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
        title="打开云剪贴板"
        @click="isLoggedIn ? emit('openApp', 'clipboard') : emit('openLogin', 'clipboard')"
      >
        <ArrowUpRight class="size-3.5" />
      </button>
    </div>

    <div v-if="!isLoggedIn" class="flex-1 flex flex-col items-center justify-center text-center gap-1 py-1">
      <Lock v-if="size !== '2x1'" class="size-4 text-muted-foreground/60" />
      <p class="text-[11px] text-muted-foreground m-0">登录后同步跨设备剪贴板</p>
    </div>

    <div
      v-else
      class="flex-1 overflow-y-auto min-h-0"
      :class="size === '2x1' ? 'pt-1 flex items-center' : 'py-1.5 space-y-1'"
    >
      <div
        v-for="item in items.slice(0, size === '2x1' ? 1 : 4)"
        :key="item.id"
        class="group w-full flex items-center justify-between gap-1.5 px-1.5 rounded-md hover:bg-foreground/[0.06] transition-colors"
        :class="size === '2x1' ? 'py-0.5' : 'py-1.5'"
      >
        <button
          type="button"
          class="text-xs text-foreground/85 truncate flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
          title="在云剪贴板中打开"
          @click="emit('openApp', 'clipboard', { query: item.title || item.filename || '' })"
        >
          {{ item.title || item.content || item.filename || '剪贴板条目' }}
        </button>
        <button
          v-if="item.type === 'text'"
          type="button"
          class="size-5 rounded hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center shrink-0 cursor-pointer"
          title="直接复制"
          @click.stop="copyText(item)"
        >
          <Copy class="size-3" />
        </button>
      </div>
      <div v-if="items.length === 0" class="h-full flex items-center justify-center text-[11px] text-muted-foreground py-3">
        暂无剪贴板记录
      </div>
    </div>
  </div>
</template>
