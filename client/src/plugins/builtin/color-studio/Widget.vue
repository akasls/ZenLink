<script setup lang="ts">
import { ref } from 'vue';
import { Copy, Shuffle } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const PALETTES = [
  { name: '极光靛蓝', colors: ['#6366f1', '#3b82f6', '#06b6d4', '#a5f3fc'] },
  { name: '落日蜜桃', colors: ['#f43f5e', '#fb7185', '#fb923c', '#fde047'] },
  { name: '森系薄荷', colors: ['#059669', '#10b981', '#34d399', '#a7f3d0'] },
  { name: '午夜丁香', colors: ['#4c1d95', '#7c3aed', '#a78bfa', '#ddd6fe'] },
];

const idx = ref(0);

function nextPalette() {
  idx.value = (idx.value + 1) % PALETTES.length;
}

async function copyHex(hex: string) {
  try {
    await navigator.clipboard.writeText(hex);
    toast.success(`已复制 ${hex}`);
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex flex-col justify-between select-none cursor-pointer"
    @click="emit('openApp', 'color-studio')"
  >
    <div class="flex items-center justify-between gap-2">
      <span class="text-xs font-semibold truncate">{{ PALETTES[idx].name }}</span>
      <button
        type="button"
        class="size-6 rounded-full bg-muted hover:bg-muted/80 flex items-center justify-center cursor-pointer shrink-0"
        title="换一组配色"
        @click.stop="nextPalette"
      >
        <Shuffle class="size-3" />
      </button>
    </div>
    <div class="grid grid-cols-4 gap-1.5 h-6">
      <button
        v-for="c in PALETTES[idx].colors"
        :key="c"
        type="button"
        class="rounded-lg cursor-pointer transition-transform hover:scale-105 active:scale-95"
        :style="{ backgroundColor: c }"
        :title="`点击复制 ${c}`"
        @click.stop="copyHex(c)"
      />
    </div>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'color-studio')"
  >
    <div
      class="zen-widget-header h-9 px-3.5 text-white flex items-center justify-between shrink-0"
      :style="{ background: `linear-gradient(135deg, ${PALETTES[idx].colors[0]} 0%, ${PALETTES[idx].colors[2]} 100%)` }"
    >
      <span class="text-xs font-semibold truncate">{{ config?.title || '调色工坊' }}</span>
      <button
        type="button"
        class="size-6 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center cursor-pointer"
        title="换一组色板"
        @click.stop="nextPalette"
      >
        <Shuffle class="size-3" />
      </button>
    </div>

    <div class="flex-1 p-2.5 grid grid-cols-2 gap-2">
      <button
        v-for="c in PALETTES[idx].colors"
        :key="c"
        type="button"
        class="rounded-xl p-2 flex flex-col justify-between text-left transition-transform hover:scale-[1.02] active:scale-95 cursor-pointer relative overflow-hidden"
        :style="{ backgroundColor: c }"
        @click.stop="copyHex(c)"
      >
        <Copy class="size-3 text-white/80 self-end drop-shadow-xs" />
        <span class="text-[10.5px] font-mono font-bold text-white drop-shadow-xs uppercase">{{ c }}</span>
      </button>
    </div>
  </div>
</template>
