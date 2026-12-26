<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { Clipboard, Copy, Lock, Plus } from 'lucide-vue-next';
import { clipboardApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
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

const authStore = useAuthStore();
const items = ref<any[]>([]);
let hasLoaded = false;
let inFlight = false;

async function load(force = false) {
  if (!props.isLoggedIn || !authStore.isAdmin || props.size === '1x1') {
    if (!props.isLoggedIn || !authStore.isAdmin) {
      items.value = [];
      hasLoaded = false;
    }
    return;
  }
  if ((!force && hasLoaded) || inFlight) return;
  inFlight = true;
  try {
    const { data } = await clipboardApi.getAll({ type: 'all' });
    if (!authStore.isAdmin) return;
    items.value = (data?.items || []).slice(0, 5);
    hasLoaded = true;
  } catch {
    // Preserve last known items on transient error
  } finally {
    inFlight = false;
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
watch([() => props.isLoggedIn, () => authStore.isAdmin], () => load(true));
watch(() => props.size, (sz) => {
  if (sz !== '1x1' && props.isLoggedIn && authStore.isAdmin && !hasLoaded) load(true);
});
useWindowCloseRefresh('clipboard', () => load(true));
</script>

<template>
  <div
    class="h-full flex flex-col bg-card text-foreground select-none min-h-0 cursor-pointer"
    @click="isLoggedIn ? emit('openApp', 'clipboard') : emit('openLogin', 'clipboard')"
  >
    <!-- Clean Unified iOS Card Header -->
    <div class="zen-widget-header px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2 shrink-0 bg-card border-b border-border/60">
      <div class="flex items-center gap-1.5 min-w-0">
        <span
          class="size-5 rounded-[6px] flex items-center justify-center text-white shrink-0 shadow-xs"
          style="background: linear-gradient(135deg, #14b8a6 0%, #0d9488 100%)"
        >
          <Clipboard class="size-3 stroke-[2.2]" />
        </span>
        <span class="text-xs font-semibold text-foreground truncate">{{ config?.title || '云剪贴板' }}</span>
      </div>
      <div class="flex items-center gap-1 shrink-0" @click.stop>
        <button
          type="button"
          class="size-5 rounded-full bg-teal-500/15 hover:bg-teal-500 text-teal-600 dark:text-teal-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          title="新建云剪贴板条目"
          aria-label="新建云剪贴板条目"
          @click="isLoggedIn ? emit('openApp', 'clipboard', { createNew: true }) : emit('openLogin', 'clipboard')"
        >
          <Plus class="size-3 stroke-[2.5]" />
        </button>
      </div>
    </div>

    <div v-if="!isLoggedIn || !authStore.isAdmin" class="flex-1 bg-card flex flex-col items-center justify-center text-center gap-1 p-3">
      <Lock v-if="size !== '2x1'" class="size-4 text-muted-foreground/75" />
      <p class="text-[11px] text-muted-foreground m-0">{{ isLoggedIn ? '仅管理员可用' : '登录后同步跨设备剪贴板' }}</p>
    </div>

    <div
      v-else
      class="flex-1 bg-card overflow-y-auto px-2.5 min-h-0"
      :class="size === '2x1' ? 'py-1 flex items-center' : 'py-2 space-y-0.5'"
    >
      <div
        v-for="item in items.slice(0, size === '2x1' ? 1 : 4)"
        :key="item.id"
        class="group w-full flex items-center justify-between gap-1.5 px-2 rounded-xl hover:bg-teal-500/10 transition-colors border-b border-border/50 last:border-b-0"
        :class="size === '2x1' ? 'py-1' : 'py-1.5'"
      >
        <button
          type="button"
          class="text-xs font-medium text-foreground truncate flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
          title="在云剪贴板中打开"
          @click.stop="emit('openApp', 'clipboard', { query: item.title || item.filename || '' })"
        >
          {{ item.title || item.content || item.filename || '剪贴板条目' }}
        </button>
        <button
          v-if="item.type === 'text'"
          type="button"
          class="size-5 rounded hover:bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0 cursor-pointer"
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
