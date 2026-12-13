<script setup lang="ts">
import { Binary } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();
</script>

<template>
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'base-bitwise')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '进制位运算' }}</div>
      <div class="text-[10.5px] font-mono text-muted-foreground truncate mt-0.5">BIN · OCT · DEC · HEX</div>
    </div>
    <span class="size-8 rounded-full bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
      <Binary class="size-4" />
    </span>
  </div>

  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'base-bitwise')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-sky-500 to-indigo-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '进制与位运算' }}</span>
      <Binary class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3 flex flex-col justify-around font-mono text-[11px]">
      <div class="flex justify-between px-2 py-1 rounded-lg bg-muted/45"><span class="text-muted-foreground">DEC</span><span>255</span></div>
      <div class="flex justify-between px-2 py-1 rounded-lg bg-muted/45"><span class="text-muted-foreground">HEX</span><span>0xFF</span></div>
      <div class="flex justify-between px-2 py-1 rounded-lg bg-muted/45"><span class="text-muted-foreground">BIN</span><span>1111 1111</span></div>
    </div>
  </div>
</template>
