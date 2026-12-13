<script setup lang="ts">
import { KeyRound } from 'lucide-vue-next';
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
    @click="emit('openApp', 'jwt-lab')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || 'JWT 解码' }}</div>
      <div class="text-[10.5px] font-mono text-muted-foreground truncate mt-0.5">Header · Payload · exp</div>
    </div>
    <span class="size-8 rounded-full bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400 flex items-center justify-center shrink-0">
      <KeyRound class="size-4" />
    </span>
  </div>

  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'jwt-lab')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-fuchsia-500 to-purple-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || 'JWT 解码器' }}</span>
      <KeyRound class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center">
      <div class="text-xs font-semibold">纯离线 JWT 令牌解析</div>
      <div class="text-[10.5px] text-muted-foreground">零上传校验签发与过期时间</div>
    </div>
  </div>
</template>
