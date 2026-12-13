<script setup lang="ts">
import { ref, inject, onMounted, onUnmounted } from 'vue';
import type { Component } from 'vue';
import { Search, Plus, X } from 'lucide-vue-next';

export interface PluginSidebarNavItem {
  id: string;
  label: string;
  icon?: Component;
  count?: number | string | null;
}

const props = withDefaults(
  defineProps<{
    /** 当前选中的导航项 ID（包含上方导航或左下角子视图） */
    activeId?: string;
    /** 左侧主导航列表 */
    navItems?: PluginSidebarNavItem[];
    /** 左下角子视图入口（如回收站、分享管理等，点击在右侧内嵌展示） */
    bottomItems?: PluginSidebarNavItem[];
    /** 是否显示左侧顶部搜索框 */
    searchable?: boolean;
    searchPlaceholder?: string;
    searchQuery?: string;
    /** 是否显示搜索框右侧圆形 '+' 新建按钮 */
    creatable?: boolean;
    createTitle?: string;
    /** 左侧导航分组标题（可选） */
    navTitle?: string;
  }>(),
  {
    activeId: '',
    navItems: () => [],
    bottomItems: () => [],
    searchable: true,
    searchPlaceholder: '搜索...',
    searchQuery: '',
    creatable: false,
    createTitle: '新建',
    navTitle: '',
  }
);

const emit = defineEmits<{
  'update:activeId': [id: string];
  'update:searchQuery': [q: string];
  select: [id: string];
  create: [];
}>();

const mobileListOpen = ref(false);

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

onMounted(() => {
  windowMobileSidebar?.register(() => {
    mobileListOpen.value = !mobileListOpen.value;
  });
});

onUnmounted(() => {
  windowMobileSidebar?.register(null);
});

function handleSelect(id: string) {
  emit('update:activeId', id);
  emit('select', id);
  mobileListOpen.value = false;
}

function handleCreate() {
  emit('create');
  mobileListOpen.value = false;
}

function onSearchInput(e: Event) {
  emit('update:searchQuery', (e.target as HTMLInputElement).value);
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative bg-transparent text-foreground">
    <!-- Mobile Drawer Backdrop -->
    <div
      v-if="mobileListOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px] transition-opacity"
      aria-hidden="true"
      @click="mobileListOpen = false"
    />

    <!-- Unified OS Left Sidebar -->
    <aside
      class="w-60 sm:w-64 border-r flex-col shrink-0 overflow-hidden z-20"
      :class="mobileListOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div v-if="searchable || creatable" class="p-3 flex items-center gap-2 shrink-0">
        <div v-if="searchable" class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            :value="props.searchQuery"
            type="text"
            :placeholder="searchPlaceholder"
            :aria-label="searchPlaceholder"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] focus:ring-2 focus:ring-primary/25 transition-all"
            @input="onSearchInput"
            @keydown.esc.stop="props.searchQuery ? emit('update:searchQuery', '') : ($event.target as HTMLInputElement).blur()"
          />
          <button
            v-if="props.searchQuery"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="emit('update:searchQuery', '')"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          v-if="creatable"
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
          :title="createTitle"
          :aria-label="createTitle"
          @click="handleCreate"
        >
          <Plus class="size-4 stroke-[2.2]" />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <div
          v-if="navTitle"
          class="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80"
        >
          {{ navTitle }}
        </div>
        <slot name="sidebar">
          <button
            v-for="item in navItems"
            :key="item.id"
            type="button"
            class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
            :class="
              activeId === item.id
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-foreground/85 hover:bg-foreground/[0.06]'
            "
            @click="handleSelect(item.id)"
          >
            <span class="flex items-center gap-2 min-w-0">
              <component :is="item.icon" v-if="item.icon" class="size-3.5 shrink-0 opacity-85" />
              <span class="truncate">{{ item.label }}</span>
            </span>
            <span
              v-if="item.count !== undefined && item.count !== null"
              class="text-[10px] font-mono tabular-nums opacity-80 shrink-0"
            >
              {{ item.count }}
            </span>
          </button>
        </slot>
      </div>

      <div
        v-if="bottomItems.length > 0 || $slots['sidebar-bottom']"
        class="p-2 border-t shrink-0 space-y-0.5"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <slot name="sidebar-bottom">
          <button
            v-for="item in bottomItems"
            :key="item.id"
            type="button"
            class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
            :class="
              activeId === item.id
                ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
            "
            @click="handleSelect(item.id)"
          >
            <span class="flex items-center gap-2 min-w-0">
              <component :is="item.icon" v-if="item.icon" class="size-3.5 shrink-0 opacity-80" />
              <span class="truncate">{{ item.label }}</span>
            </span>
            <span
              v-if="item.count !== undefined && item.count !== null"
              class="text-[10px] font-mono tabular-nums opacity-75 shrink-0"
            >
              {{ item.count }}
            </span>
          </button>
        </slot>
      </div>
    </aside>

    <!-- Right Main Content Area -->
    <main class="flex-1 min-w-0 flex flex-col overflow-y-auto px-4 sm:px-6 pt-4 sm:pt-5 pb-10 box-border">
      <slot />
    </main>
  </div>
</template>
