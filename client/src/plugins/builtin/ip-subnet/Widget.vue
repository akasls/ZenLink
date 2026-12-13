<script setup lang="ts">
import { Network } from 'lucide-vue-next';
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
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'ip-subnet')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '网络与子网' }}</div>
      <div class="text-[10.5px] font-mono text-muted-foreground truncate mt-0.5">CIDR /24 · 常用端口</div>
    </div>
    <span class="size-8 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
      <Network class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'ip-subnet')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-sky-600 to-blue-700 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '网络与子网' }}</span>
      <Network class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3 flex flex-col justify-around text-xs font-mono">
      <div class="flex justify-between px-2 py-1 rounded-lg bg-muted/45">
        <span class="text-muted-foreground">/24</span><span>254 主机</span>
      </div>
      <div class="flex justify-between px-2 py-1 rounded-lg bg-muted/45">
        <span class="text-muted-foreground">/16</span><span>65,534 主机</span>
      </div>
      <div class="flex justify-between px-2 py-1 rounded-lg bg-muted/45">
        <span class="text-muted-foreground">SSH/HTTPS</span><span>22 / 443</span>
      </div>
    </div>
  </div>
</template>
