<script setup lang="ts">
import { Settings, ArrowUpRight } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
  isLoggedIn: boolean;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
  openLogin: [targetView: string];
}>();

function openAdmin() {
  if (props.isLoggedIn) emit('openApp', 'admin');
  else emit('openLogin', 'admin');
}
</script>

<template>
  <div class="h-full flex items-center justify-between gap-2 select-none">
    <div class="flex items-center gap-2 min-w-0">
      <div class="size-7 rounded-lg bg-foreground/10 flex items-center justify-center shrink-0">
        <Settings class="size-4 text-foreground/85" />
      </div>
      <div class="min-w-0">
        <div class="text-xs font-semibold text-foreground/95 truncate">{{ config?.title || '系统设置' }}</div>
        <div class="text-[11px] text-muted-foreground truncate">站点、安全与存储管理</div>
      </div>
    </div>
    <button
      type="button"
      class="px-2.5 py-1 rounded-lg bg-foreground/10 hover:bg-foreground/15 text-foreground text-[11px] font-medium transition-colors inline-flex items-center gap-1 shrink-0 cursor-pointer"
      @click="openAdmin"
    >
      <span>打开</span>
      <ArrowUpRight class="size-3" />
    </button>
  </div>
</template>
