<script setup lang="ts">
import { Mic } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

const props = defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
const BARS = [28, 46, 72, 40, 88, 60, 34, 78, 52, 92, 44, 66, 30];
</script>

<template>
  <div class="h-full w-full flex flex-col justify-between p-3 bg-card text-foreground select-none">
    <div class="flex items-center justify-between">
      <span class="text-[11px] font-semibold text-muted-foreground">语音备忘录</span>
      <span class="size-5 rounded-full bg-rose-500/15 text-rose-500 flex items-center justify-center">
        <Mic class="size-3" />
      </span>
    </div>
    <div class="flex items-center justify-center gap-1 h-10 my-auto">
      <span
        v-for="(h, i) in (props.size === '2x1' ? BARS.slice(0, 9) : BARS)"
        :key="i"
        class="w-1 rounded-full bg-rose-500/80"
        :style="{ height: `${Math.round(h * 0.36)}px` }"
      />
    </div>
    <div class="text-[10px] text-muted-foreground truncate">点击开始离线录音 / 回放</div>
  </div>
</template>
