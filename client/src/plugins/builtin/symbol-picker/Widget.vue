<script setup lang="ts">
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const QUICK_SYMS = ['→', '✓', '★', '⌘', '±', '∞', '🔥', '✨'];

async function copySym(s: string) {
  try {
    await navigator.clipboard.writeText(s);
    toast.success(`已复制 ${s}`);
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div
    v-if="size === '2x1'"
    class="h-full px-3 py-2 bg-card text-foreground flex flex-col justify-between select-none cursor-pointer"
    @click="emit('openApp', 'symbol-picker')"
  >
    <div class="text-[10.5px] font-semibold text-muted-foreground">快捷符号 · 点击即复制</div>
    <div class="grid grid-cols-4 gap-1">
      <button
        v-for="s in QUICK_SYMS.slice(0, 4)"
        :key="s"
        type="button"
        class="h-7 rounded-lg bg-muted/60 hover:bg-primary hover:text-primary-foreground text-sm font-medium transition-colors cursor-pointer"
        @click.stop="copySym(s)"
      >
        {{ s }}
      </button>
    </div>
  </div>

  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'symbol-picker')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-amber-400 to-orange-500 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '符号与表情' }}</span>
      <span class="text-[10px] text-white/85">点击复制</span>
    </div>
    <div class="flex-1 p-2.5 grid grid-cols-4 gap-1.5 content-center">
      <button
        v-for="s in QUICK_SYMS"
        :key="s"
        type="button"
        class="aspect-square rounded-xl bg-muted/50 hover:bg-primary hover:text-primary-foreground text-base font-medium transition-colors cursor-pointer flex items-center justify-center"
        @click.stop="copySym(s)"
      >
        {{ s }}
      </button>
    </div>
  </div>
</template>
