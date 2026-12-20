<script setup lang="ts">
import { ref, computed, watch, inject, provide, onMounted, onUnmounted, type Component } from 'vue';
import { Search, X } from 'lucide-vue-next';

export interface SuiteToolItem {
  id: string;
  label: string;
  group?: string;
  icon: Component;
  component: Component;
}

const props = withDefaults(
  defineProps<{
    tools: SuiteToolItem[];
    suiteKey?: string;
    defaultToolId?: string;
    active?: boolean;
    searchable?: boolean;
    searchPlaceholder?: string;
    layout?: 'auto' | 'tabs' | 'sidebar';
  }>(),
  {
    active: true,
    searchable: false,
    searchPlaceholder: '搜索工具... (按 / 聚焦)',
    layout: 'auto',
  }
);

const useTopTabs = computed(
  () =>
    props.layout === 'tabs' ||
    (props.layout === 'auto' && !props.searchable && props.tools.length <= 7)
);

function loadInitialToolId(): string {
  if (props.suiteKey) {
    try {
      const saved = localStorage.getItem(`zl_suite_tool_${props.suiteKey}`);
      if (saved && props.tools.some((t) => t.id === saved)) return saved;
    } catch {}
  }
  return props.defaultToolId || props.tools[0]?.id || '';
}

const activeToolId = ref<string>(loadInitialToolId());
const searchQuery = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);
const mobileSidebarOpen = ref(false);

watch(activeToolId, (id) => {
  if (!props.suiteKey || !id) return;
  try {
    localStorage.setItem(`zl_suite_tool_${props.suiteKey}`, id);
  } catch {}
});

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

// 顶部标签模式：按当前活跃工具 ID 透明转发子模块的移动端侧栏开关（完全兼容 KeepAlive）
// 左侧栏模式（如 21 工具开发者工具箱）：统一由套件壳接管移动端抽屉
const childSidebarMap = new Map<string, () => void>();
const fnToToolId = new WeakMap<() => void, string>();
let lastRegisteredFn: (() => void) | null = null;
function syncTopTabsMobileSidebar() {
  if (!useTopTabs.value) return;
  if (props.active === false) {
    mobileSidebarHost?.register(null);
    return;
  }
  mobileSidebarHost?.register(childSidebarMap.get(activeToolId.value) ?? null);
}

provide(
  'zenWindowMobileSidebar',
  useTopTabs.value
    ? {
        register(fn: (() => void) | null) {
          const id = activeToolId.value;
          if (!id) return;
          if (fn) {
            childSidebarMap.set(id, fn);
            fnToToolId.set(fn, id);
            lastRegisteredFn = fn;
          } else {
            // 防止 KeepAlive 淘汰旧工具时在 onUnmounted 中误删当前活跃工具的侧栏回调
            if (lastRegisteredFn && childSidebarMap.get(id) === lastRegisteredFn) {
              const owner = fnToToolId.get(lastRegisteredFn);
              if (owner === id) childSidebarMap.delete(id);
            }
          }
          syncTopTabsMobileSidebar();
        },
      }
    : null
);

watch(
  [() => props.active, activeToolId],
  ([isActive]) => {
    if (useTopTabs.value) {
      syncTopTabsMobileSidebar();
    } else if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

const filteredTools = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return props.tools;
  return props.tools.filter((t) => t.label.toLowerCase().includes(q) || (t.group || '').toLowerCase().includes(q));
});

const groupedTools = computed(() => {
  const groups: Array<{ label: string; items: SuiteToolItem[] }> = [];
  const map = new Map<string, SuiteToolItem[]>();
  for (const t of filteredTools.value) {
    const g = t.group || '';
    let list = map.get(g);
    if (!list) {
      list = [];
      map.set(g, list);
      groups.push({ label: g, items: list });
    }
    list.push(t);
  }
  return groups;
});

const currentTool = computed(
  () => props.tools.find((t) => t.id === activeToolId.value) || props.tools[0]
);

function selectTool(id: string) {
  activeToolId.value = id;
  mobileSidebarOpen.value = false;
}

function stepTool(delta: number) {
  const list = filteredTools.value;
  if (list.length === 0) return;
  const idx = list.findIndex((t) => t.id === activeToolId.value);
  const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  activeToolId.value = list[nextIdx].id;
}

function handleSuiteSelectEvent(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== props.suiteKey || !detail.toolId) return;
  if (props.tools.some((t) => t.id === detail.toolId)) {
    activeToolId.value = detail.toolId;
    mobileSidebarOpen.value = false;
  }
}

function handleSuiteKeydown(e: KeyboardEvent) {
  if (props.active === false) return;
  const target = e.target as HTMLElement | null;
  const isTyping =
    target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

  if (e.key === '/' && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && props.searchable) {
    e.preventDefault();
    searchInputRef.value?.focus();
    searchInputRef.value?.select();
    return;
  }
  if (
    e.altKey &&
    (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')
  ) {
    e.preventDefault();
    stepTool(e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1);
  }
}

onMounted(() => {
  window.addEventListener('zenlink:suite-select', handleSuiteSelectEvent);
  window.addEventListener('keydown', handleSuiteKeydown);
});

onUnmounted(() => {
  mobileSidebarHost?.register(null);
  window.removeEventListener('zenlink:suite-select', handleSuiteSelectEvent);
  window.removeEventListener('keydown', handleSuiteKeydown);
});
</script>

<template>
  <!-- 顶部 iOS 胶囊标签导航模式（3–7 个工具的轻量套件：无冗余左侧栏，PC/移动端一触直达） -->
  <div v-if="useTopTabs" class="relative flex-1 min-h-0 h-full flex flex-col overflow-hidden">
    <nav
      class="px-3 sm:px-5 py-2 border-b flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
      aria-label="工具切换"
    >
      <div class="flex items-center gap-1.5 sm:mx-auto">
        <button
          v-for="item in props.tools"
          :key="item.id"
          type="button"
          class="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs whitespace-nowrap transition-colors duration-100 cursor-pointer"
          :class="
            activeToolId === item.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
          "
          @click="selectTool(item.id)"
        >
          <component :is="item.icon" class="size-3.5 shrink-0 opacity-90" />
          <span>{{ item.label }}</span>
        </button>
      </div>
    </nav>

    <main class="zen-suite-pane flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <KeepAlive :max="6">
        <component
          :is="currentTool.component"
          v-if="currentTool"
          :key="currentTool.id"
          :active="active"
        />
      </KeepAlive>
    </main>
  </div>

  <!-- 左侧可搜索分组导航模式（8+ 工具的重型套件，如 21 工具开发者工具箱） -->
  <div v-else class="relative flex-1 min-h-0 h-full flex overflow-hidden">
    <!-- 移动端侧栏遮罩 -->
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden fixed inset-0 z-20 bg-black/35 backdrop-blur-[2px]"
      @click="mobileSidebarOpen = false"
    />

    <!-- 左侧统一工具导航栏 -->
    <aside
      class="w-48 sm:w-52 shrink-0 flex flex-col border-r overflow-hidden transition-transform duration-200 z-30"
      :class="[
        'fixed md:static inset-y-0 left-0',
        mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
      ]"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div v-if="searchable" class="p-2.5 shrink-0">
        <div class="relative">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref="searchInputRef"
            v-model="searchQuery"
            type="text"
            :placeholder="searchPlaceholder"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown.down.prevent="stepTool(1)"
            @keydown.up.prevent="stepTool(-1)"
            @keydown.escape="searchQuery = ''; searchInputRef?.blur()"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
      </div>

      <nav class="flex-1 overflow-y-auto px-2 py-2.5 space-y-3">
        <div v-for="grp in groupedTools" :key="grp.label || '_default'" class="space-y-0.5">
          <div
            v-if="grp.label"
            class="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/75"
          >
            {{ grp.label }}
          </div>
          <button
            v-for="item in grp.items"
            :key="item.id"
            type="button"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs cursor-pointer text-left"
            :class="
              activeToolId === item.id
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-foreground/85 hover:bg-foreground/[0.06]'
            "
            @click="selectTool(item.id)"
          >
            <component :is="item.icon" class="size-3.5 shrink-0 opacity-85" />
            <span class="truncate">{{ item.label }}</span>
          </button>
        </div>
        <div v-if="filteredTools.length === 0" class="py-8 text-center text-xs text-muted-foreground">
          无匹配工具
        </div>
      </nav>
    </aside>

    <!-- 右侧工具主工作区 -->
    <main class="zen-suite-pane flex-1 min-w-0 min-h-0 h-full flex flex-col overflow-hidden">
      <KeepAlive :max="6">
        <component
          :is="currentTool.component"
          v-if="currentTool"
          :key="currentTool.id"
          :active="active"
        />
      </KeepAlive>
    </main>
  </div>
</template>
