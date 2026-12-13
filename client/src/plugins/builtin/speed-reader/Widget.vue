<script setup lang="ts">
import { BookOpen } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full flex flex-col justify-between p-3 bg-card text-foreground select-none">
    <div class="flex items-center justify-between">
      <span class="text-[11px] font-semibold text-muted-foreground">专注速读</span>
      <span class="size-5 rounded-full bg-amber-500/15 text-amber-500 flex items-center justify-center">
        <BookOpen class="size-3" />
      </span>
    </div>
    <div class="my-auto text-center">
      <div class="text-lg font-bold tracking-wide">
        专<span class="text-rose-500">注</span>阅读
      </div>
      <div class="text-[10px] text-muted-foreground mt-0.5">320 WPM · ORP 焦点</div>
    </div>
    <div class="text-[10px] text-muted-foreground truncate">点击粘贴文章开启速读</div>
  </div>
</template>
