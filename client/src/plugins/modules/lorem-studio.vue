<script setup lang="ts">
import { ref, computed } from 'vue';
import { Copy, Check, RefreshCw } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const CN_PARAGRAPHS = [
  '清晨的微光穿过玻璃幕墙，洒在整洁有序的桌面上。良好的界面设计应当如同空气一般自然，既不喧宾夺主，又能在每一次点击与滑动之间给予恰到好处的物理反馈。',
  '当信息以清晰的层级与舒适的留白呈现时，阅读本身便成为一种享受。我们在字距、行高与色彩对比度上反复推敲，只为让不同尺寸的屏幕都能展现出一致的精致质感。',
  '高效的数字工作台不仅用于收纳网址与笔记，更是一处能随时回归专注的个人空间。借助离线工具与敏捷快捷键，琐碎的日常计算与格式转换都能在几秒内从容完成。',
  '好的产品演进往往源自对细节的持续打磨：一处恰如其分的圆角弧度、一段顺滑自然的过渡动画、一次毫不费力的键盘导航，共同构筑起值得信赖的使用体验。',
  '在多设备协作与隐私保护并重的今天，将个人数据稳妥地保存在可控环境之中，同时保留云端同步的便捷，是现代自建数字生态的理想形态。',
];

const EN_PARAGRAPHS = [
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris.',
  'Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt.',
  'Curabitur pretium tincidunt lacus. Nulla gravida orci a odio. Nullam varius, turpis et commodo pharetra, est eros bibendum elit, nec luctus magna felis sollicitudin mauris.',
  'Integer in mauris eu nibh euismod gravida. Duis ac tellus et risus vulputate vehicula. Donec lobortis risus a elit. Etiam tempor ultrices velit, non tincidunt sapien efficitur ut.',
  'Praesent dapibus, neque id cursus faucibus, tortor neque egestas augue, eu vulputate magna eros eu erat. Aliquam erat volutpat. Nam dui mi, tincidunt quis, accumsan porttitor.',
];

const lang = ref<'zh' | 'en'>('zh');
const paragraphs = ref(3);
const offset = ref(0);
const copied = ref(false);

const generated = computed(() => {
  const pool = lang.value === 'zh' ? CN_PARAGRAPHS : EN_PARAGRAPHS;
  const count = Math.max(1, Math.min(8, paragraphs.value));
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(pool[(i + offset.value) % pool.length]);
  }
  return out.join('\n\n');
});

async function copyText() {
  try {
    await navigator.clipboard.writeText(generated.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1400);
    toast.success(`已复制 ${paragraphs.value} 段占位文本`);
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-5 gap-4 overflow-hidden">
    <div class="rounded-2xl border bg-card/85 p-4 flex flex-wrap items-center justify-between gap-3 shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="flex items-center gap-2.5 flex-wrap">
        <div class="inline-flex p-0.5 rounded-full bg-foreground/[0.06]">
          <button
            type="button"
            class="px-3.5 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
            :class="lang === 'zh' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="lang = 'zh'"
          >
            中文排版
          </button>
          <button
            type="button"
            class="px-3.5 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
            :class="lang === 'en' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="lang = 'en'"
          >
            English Lorem
          </button>
        </div>

        <label class="inline-flex items-center gap-2 text-xs text-muted-foreground">
          <span class="tabular-nums">{{ paragraphs }} 段</span>
          <input v-model.number="paragraphs" type="range" min="1" max="8" step="1" class="w-24 accent-primary cursor-pointer" />
        </label>
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          class="h-8 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.14] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          @click="offset++"
        >
          <RefreshCw class="size-3.5" />
          <span>换一组</span>
        </button>
        <button
          type="button"
          class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 active:scale-95 transition-all"
          @click="copyText"
        >
          <Check v-if="copied" class="size-3.5" />
          <Copy v-else class="size-3.5" />
          <span>{{ copied ? '已复制' : '复制全文' }}</span>
        </button>
      </div>
    </div>

    <div class="flex-1 min-h-0 rounded-2xl border bg-card/85 p-5 overflow-y-auto" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="max-w-2xl mx-auto text-sm leading-8 text-foreground/90 whitespace-pre-wrap">
        {{ generated }}
      </div>
    </div>
  </div>
</template>
