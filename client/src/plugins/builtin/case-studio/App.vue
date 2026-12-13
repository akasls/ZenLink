<script setup lang="ts">
import { ref, computed } from 'vue';
import { Copy, Check } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const input = ref('zenLink_dynamicIslandStatus');
const copiedKey = ref('');

function splitWords(raw: string): string[] {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

function cap(w: string): string {
  return w ? w[0].toUpperCase() + w.slice(1) : '';
}

const variants = computed(() => {
  const words = splitWords(input.value);
  if (words.length === 0) return [];
  return [
    { key: 'camel', label: 'camelCase (小驼峰)', value: words[0] + words.slice(1).map(cap).join('') },
    { key: 'pascal', label: 'PascalCase (大驼峰)', value: words.map(cap).join('') },
    { key: 'snake', label: 'snake_case (下划线)', value: words.join('_') },
    { key: 'const', label: 'SCREAMING_SNAKE (常量)', value: words.join('_').toUpperCase() },
    { key: 'kebab', label: 'kebab-case (短横线)', value: words.join('-') },
    { key: 'dot', label: 'dot.case (点分隔)', value: words.join('.') },
    { key: 'path', label: 'path/case (路径风格)', value: words.join('/') },
    { key: 'title', label: 'Title Case (标题格式)', value: words.map(cap).join(' ') },
  ];
});

async function copyVal(key: string, val: string) {
  try {
    await navigator.clipboard.writeText(val);
    copiedKey.value = key;
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = '';
    }, 1400);
    toast.success(`已复制 ${val}`);
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6">
    <div class="max-w-3xl mx-auto space-y-5">
      <div class="rounded-2xl border bg-card/85 p-4 space-y-2" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <label class="text-xs font-semibold text-foreground block">输入任意变量名、接口字段或英文短语</label>
        <input
          v-model="input"
          type="text"
          placeholder="例如：user_profile_settings / getHTTPResponseCode"
          class="w-full h-11 px-4 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:bg-foreground/[0.1]"
        />
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          v-for="v in variants"
          :key="v.key"
          type="button"
          class="group rounded-2xl border bg-card/85 hover:border-primary/40 p-4 text-left transition-all cursor-pointer flex items-center justify-between gap-3"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          @click="copyVal(v.key, v.value)"
        >
          <div class="min-w-0">
            <div class="text-[11px] text-muted-foreground">{{ v.label }}</div>
            <div class="text-sm font-mono font-semibold text-foreground truncate mt-1">{{ v.value }}</div>
          </div>
          <span class="size-8 rounded-full bg-foreground/[0.06] group-hover:bg-primary group-hover:text-primary-foreground flex items-center justify-center shrink-0 transition-colors">
            <Check v-if="copiedKey === v.key" class="size-3.5" />
            <Copy v-else class="size-3.5" />
          </span>
        </button>
      </div>
    </div>
  </div>
</template>
