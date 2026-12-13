<script setup lang="ts">
import { Lock } from 'lucide-vue-next';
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
    @click="emit('openApp', 'crypto-vault')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '加密与哈希' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">AES-256-GCM · SHA-256</div>
    </div>
    <span class="size-8 rounded-full bg-slate-500/15 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
      <Lock class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'crypto-vault')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-slate-700 to-zinc-900 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '加密与哈希' }}</span>
      <Lock class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center">
      <div class="text-xs font-semibold">原生 Web Crypto 端到端加密</div>
      <div class="text-[10.5px] text-muted-foreground">离线加解密敏感文本与校验文件 SHA-256</div>
    </div>
  </div>
</template>
