<script setup lang="ts">
import { ShieldCheck, Copy } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const WORDS = [
  'amber', 'breeze', 'cedar', 'coral', 'delta', 'ember', 'fjord', 'glacier',
  'harbor', 'ivory', 'jasper', 'lotus', 'maple', 'nebula', 'olive', 'prism',
  'quartz', 'river', 'solar', 'timber', 'velvet', 'willow', 'zephyr', 'zenith',
];

function genQuickPassphrase(): string {
  const buf = new Uint32Array(5);
  crypto.getRandomValues(buf);
  const picked = [0, 1, 2, 3].map((i) => {
    const w = WORDS[buf[i] % WORDS.length];
    return w.charAt(0).toUpperCase() + w.slice(1);
  });
  return `${picked.join('-')}-${(buf[4] % 90) + 10}`;
}

async function copyQuick() {
  const p = genQuickPassphrase();
  try {
    await navigator.clipboard.writeText(p);
    toast.success('已生成并复制高强度词组密码');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'pass-audit')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '密码安全' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">纯本地熵值检测 · 词组密码</div>
    </div>
    <button
      type="button"
      class="h-7 px-2.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 hover:bg-emerald-500/25 active:scale-95 transition-all cursor-pointer"
      @click.stop="copyQuick"
    >
      <Copy class="size-3" />
      <span>生成</span>
    </button>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'pass-audit')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-emerald-500 to-teal-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '密码安全实验室' }}</span>
      <ShieldCheck class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-2.5 text-center">
      <div class="text-xs text-muted-foreground">离线零上传 · 安全随机生成</div>
      <button
        type="button"
        class="h-8 px-4 rounded-full bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-600 active:scale-95 transition-all cursor-pointer shadow-xs"
        @click.stop="copyQuick"
      >
        <Copy class="size-3.5" />
        <span>一键复制词组密码</span>
      </button>
    </div>
  </div>
</template>
