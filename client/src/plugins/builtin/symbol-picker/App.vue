<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Search } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';

const props = defineProps<{ active?: boolean }>();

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
const mobileSidebarOpen = ref(false);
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

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  mobileSidebarHost?.register(null);
});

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
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[216px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="p-3">
        <div class="relative">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            v-model="query"
            type="text"
            placeholder="搜索分类..."
            class="w-full h-8 pl-8 pr-2.5 rounded-full bg-muted/60 text-xs outline-none"
          />
        </div>
      </div>

      <div class="flex-1 overflow-y-auto px-2.5 space-y-1">
        <button
          v-for="g in GROUPS"
          :key="g.id"
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-medium transition-colors cursor-pointer"
          :class="
            activeGroupId === g.id && !query.trim()
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'bg-transparent hover:bg-muted/60 text-foreground'
          "
          @click="activeGroupId = g.id; query = ''; mobileSidebarOpen = false"
        >
          <span>{{ g.name }}</span>
          <span class="text-[10.5px] opacity-70 tabular-nums">{{ g.items.length }}</span>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Grid -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7 space-y-6">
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
