<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Search } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';

defineProps<{ active?: boolean }>();

const GROUPS = [
  {
    id: 'arrows',
    name: '箭头与按键',
    items: ['←', '→', '↑', '↓', '↔', '↕', '↖', '↗', '↘', '↙', '⇐', '⇒', '⇔', '↩', '↪', '⌘', '⌥', '⇧', '⌃', '⌫', '↵', '⎋', '⇥', '␣'],
  },
  {
    id: 'math',
    name: '数学与逻辑',
    items: ['±', '×', '÷', '≠', '≈', '≤', '≥', '∞', '∑', '∏', '√', '∫', '∂', '∆', 'π', 'θ', 'λ', 'μ', 'σ', 'Ω', '∈', '∉', '⊂', '∪', '∩', '∀', '∃', '°', '‰'],
  },
  {
    id: 'badges',
    name: '星标与状态',
    items: ['✓', '✔', '✗', '✘', '★', '☆', '✦', '✧', '❖', '◆', '◇', '●', '○', '■', '□', '▲', '△', '▼', '▽', '§', '©', '®', '™', '•', '·', '—', '…', '※'],
  },
  {
    id: 'currency',
    name: '货币与编号',
    items: ['¥', '$', '€', '£', '₩', '₹', '₿', '¢', '①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'],
  },
  {
    id: 'emoji',
    name: '常用 Emoji',
    items: ['✨', '🔥', '🚀', '💡', '🎯', '📌', '📝', '✅', '⚡', '🎉', '❤️', '👍', '👏', '🙌', '🤔', '😅', '🥳', '😎', '🌟', '🌈', '☕', '🍀', '🎵', '💻', '📱', '🔒', '🛡️', '📦'],
  },
];

const authStore = useAuthStore();
function getRecentKey() {
  return authStore.isLoggedIn ? 'zl_recent_symbols_v1' : 'zl_recent_symbols_guest_v1';
}
const activeGroupId = ref('arrows');
const query = ref('');
const recent = ref<string[]>(loadRecent());

watch(() => authStore.isLoggedIn, () => {
  recent.value = loadRecent();
});

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(getRecentKey());
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

const visibleGroups = computed(() => {
  if (query.value.trim()) {
    const q = query.value.trim().toLowerCase();
    return GROUPS.filter((g) => g.name.toLowerCase().includes(q) || g.items.some((i) => i.includes(q)));
  }
  return GROUPS.filter((g) => g.id === activeGroupId.value);
});

async function pickSymbol(sym: string) {
  try {
    await navigator.clipboard.writeText(sym);
    recent.value = [sym, ...recent.value.filter((x) => x !== sym)].slice(0, 12);
    try {
      localStorage.setItem(getRecentKey(), JSON.stringify(recent.value));
    } catch {}
    toast.success(`已复制 ${sym}`);
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="h-full w-full flex flex-col overflow-hidden">
    <!-- Top Category Pill Strip + Compact Search -->
    <div
      class="px-4 sm:px-5 py-2.5 border-b flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 shrink-0"
      :style="{ borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 flex-1 py-0.5">
        <button
          v-for="g in GROUPS"
          :key="g.id"
          type="button"
          class="inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer shrink-0"
          :class="
            activeGroupId === g.id && !query.trim()
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/80 hover:bg-foreground/[0.1] hover:text-foreground'
          "
          @click="activeGroupId = g.id; query = ''"
        >
          <span>{{ g.name }}</span>
          <span class="text-[10px] opacity-70 tabular-nums">{{ g.items.length }}</span>
        </button>
      </div>

      <div class="relative w-full sm:w-44 shrink-0">
        <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input
          v-model="query"
          type="text"
          placeholder="搜索符号或分类..."
          class="w-full h-8 pl-8 pr-2.5 rounded-full bg-foreground/[0.06] text-xs outline-none focus:bg-foreground/[0.1] transition-colors"
        />
      </div>
    </div>

    <!-- Main Grid -->
    <main class="flex-1 min-h-0 min-w-0 overflow-y-auto p-4 sm:p-6 space-y-6">
      <!-- Recently Used -->
      <div v-if="recent.length > 0" class="space-y-2">
        <div class="text-xs font-semibold text-muted-foreground">最近使用</div>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="s in recent"
            :key="s"
            type="button"
            class="size-11 rounded-2xl bg-muted/45 hover:bg-primary hover:text-primary-foreground text-lg flex items-center justify-center transition-all active:scale-95 cursor-pointer"
            @click="pickSymbol(s)"
          >
            {{ s }}
          </button>
        </div>
      </div>

      <div v-if="visibleGroups.length === 0" class="py-16 text-center text-xs text-muted-foreground">
        未找到与「{{ query }}」匹配的符号或分类
      </div>

      <div v-for="g in visibleGroups" :key="g.id" class="space-y-3">
        <h2 class="text-base font-semibold">{{ g.name }}</h2>
        <div class="grid grid-cols-5 sm:grid-cols-7 md:grid-cols-8 gap-2">
          <button
            v-for="s in g.items"
            :key="s"
            type="button"
            class="aspect-square rounded-2xl bg-muted/35 hover:bg-primary hover:text-primary-foreground border border-border/40 text-xl flex items-center justify-center transition-all hover:scale-105 active:scale-95 cursor-pointer"
            @click="pickSymbol(s)"
          >
            {{ s }}
          </button>
        </div>
      </div>
    </main>
  </div>
</template>
