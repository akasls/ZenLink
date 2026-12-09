<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Search, X, ChevronDown, Command } from 'lucide-vue-next';
import {
  useSiteStore,
  DEFAULT_SEARCH_ENGINES,
  isValidSearchEngineUrl,
  type SearchEngineItem,
} from '@/stores/site';
import { useWallpaperStore } from '@/stores/wallpaper';

const props = defineProps<{
  borderless?: boolean;
}>();

const modelValue = defineModel<string>({ default: '' });
const emit = defineEmits<{
  openCommandPalette: [];
}>();

const siteStore = useSiteStore();
const wallpaperStore = useWallpaperStore();

const ENGINE_ACTIVE_KEY = 'zenlink_search_hero_engine';
const inputRef = ref<HTMLInputElement | null>(null);
const engineMenuOpen = ref(false);
const menuWrapperRef = ref<HTMLElement | null>(null);

const searchEngines = computed<SearchEngineItem[]>(() =>
  siteStore.searchEngines.length > 0 ? siteStore.searchEngines : DEFAULT_SEARCH_ENGINES
);

function findEngine(id: string | null | undefined): SearchEngineItem {
  return searchEngines.value.find((e) => e.id === id) || searchEngines.value[0] || DEFAULT_SEARCH_ENGINES[0];
}

function getInitialEngine(): SearchEngineItem {
  try {
    const saved = localStorage.getItem(ENGINE_ACTIVE_KEY);
    if (saved && searchEngines.value.some((e) => e.id === saved)) {
      return findEngine(saved);
    }
  } catch {}
  return findEngine(siteStore.defaultEngine);
}

const selectedEngineId = ref<string>(getInitialEngine().id);
const selectedEngine = computed<SearchEngineItem>(() => findEngine(selectedEngineId.value));

watch(
  () => siteStore.defaultEngine,
  (next) => {
    if (next && searchEngines.value.some((e) => e.id === next)) {
      selectedEngineId.value = next;
    }
  }
);

watch(
  () => searchEngines.value.map((e) => e.id).join(','),
  () => {
    if (!searchEngines.value.some((e) => e.id === selectedEngineId.value)) {
      selectedEngineId.value = findEngine(siteStore.defaultEngine).id;
    }
  }
);

function selectEngine(eng: SearchEngineItem) {
  selectedEngineId.value = eng.id;
  engineMenuOpen.value = false;
  try {
    localStorage.setItem(ENGINE_ACTIVE_KEY, eng.id);
  } catch {}
  inputRef.value?.focus();
}

function buildEngineUrl(template: string, query: string): string {
  const encoded = encodeURIComponent(query);
  if (template.includes('{q}')) return template.replace(/\{q\}/g, encoded);
  return template + encoded;
}

function handleSearch() {
  const q = modelValue.value.trim();
  if (!q) return;
  const hasHttpProto = /^https?:\/\//i.test(q);
  const looksLikeDomain = !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(q) && q.includes('.') && !q.includes(' ');
  if (hasHttpProto || looksLikeDomain) {
    const candidate = hasHttpProto ? q : `https://${q}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        window.open(parsed.href, '_blank', 'noopener,noreferrer');
        return;
      }
    } catch {}
  }
  const target = buildEngineUrl(selectedEngine.value.url, q);
  if (isValidSearchEngineUrl(target)) {
    window.open(target, '_blank', 'noopener,noreferrer');
  }
}

function handleDocClick(e: MouseEvent) {
  if (engineMenuOpen.value && menuWrapperRef.value && !menuWrapperRef.value.contains(e.target as Node)) {
    engineMenuOpen.value = false;
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && engineMenuOpen.value) {
    engineMenuOpen.value = false;
    return;
  }
  if (
    e.key === '/' &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    document.activeElement?.tagName !== 'INPUT' &&
    document.activeElement?.tagName !== 'TEXTAREA' &&
    !(document.activeElement as HTMLElement)?.isContentEditable
  ) {
    e.preventDefault();
    inputRef.value?.focus();
  }
}

onMounted(() => {
  document.addEventListener('click', handleDocClick);
  window.addEventListener('keydown', handleKeydown);
});

onUnmounted(() => {
  document.removeEventListener('click', handleDocClick);
  window.removeEventListener('keydown', handleKeydown);
});

const isLight = computed(() => wallpaperStore.isLightWallpaper);
const useDarkGlass = computed(() => !wallpaperStore.isLightWallpaper);
const searchStyle = computed(() => wallpaperStore.config.searchStyle);
const isTransparentSurface = computed(() => Boolean(props.borderless) || searchStyle.value === 'minimal');
const darkTextOnSurface = computed(() =>
  isTransparentSurface.value ? isLight.value : !useDarkGlass.value
);

const widthClass = computed(() => {
  switch (wallpaperStore.config.searchWidth) {
    case 'compact':
      return 'max-w-[30rem]';
    case 'wide':
      return 'max-w-[46rem]';
    case 'normal':
    default:
      return 'max-w-[38rem]';
  }
});

const containerClass = computed(() => {
  if (props.borderless) {
    const radius = searchStyle.value === 'pill' ? 'rounded-full px-2.5' : 'rounded-2xl px-2';
    return isLight.value
      ? `${radius} border-0 bg-black/[0.04] focus-within:bg-black/[0.08] backdrop-blur-md`
      : `${radius} border-0 bg-white/[0.07] focus-within:bg-white/[0.13] backdrop-blur-md`;
  }
  if (searchStyle.value === 'minimal') {
    return isLight.value
      ? 'rounded-none border-0 border-b border-zinc-900/25 focus-within:border-zinc-900/60 bg-transparent px-1'
      : 'rounded-none border-0 border-b border-white/25 focus-within:border-white/70 bg-transparent px-1';
  }
  const radius = searchStyle.value === 'pill' ? 'rounded-full pl-2.5 pr-2.5' : 'rounded-2xl pl-2 pr-2';
  return `${radius} zen-os-glass backdrop-blur-2xl border`;
});
</script>

<template>
  <div class="w-full mx-auto relative transition-all duration-200" :class="widthClass">
    <div
      class="w-full h-12 sm:h-[3.25rem] flex items-center gap-1.5 transition-all duration-200"
      :class="containerClass"
    >
      <!-- Engine Picker -->
      <div ref="menuWrapperRef" class="relative shrink-0">
        <button
          type="button"
          :aria-expanded="engineMenuOpen"
          aria-haspopup="listbox"
          class="h-8 sm:h-9 px-2.5 sm:px-3 flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer"
          :class="[
            searchStyle === 'pill' ? 'rounded-full' : 'rounded-xl',
            darkTextOnSurface
              ? 'bg-black/[0.06] hover:bg-black/[0.12] text-zinc-800'
              : 'bg-white/[0.1] hover:bg-white/[0.18] text-white/90',
          ]"
          title="切换搜索引擎"
          @click.stop="engineMenuOpen = !engineMenuOpen"
        >
          <span class="max-w-[4.5rem] truncate">{{ selectedEngine.name }}</span>
          <ChevronDown class="size-3 opacity-70 transition-transform duration-150" :class="{ 'rotate-180': engineMenuOpen }" />
        </button>

        <Transition
          enter-active-class="transition duration-150 ease-out"
          enter-from-class="opacity-0 translate-y-1 scale-95"
          enter-to-class="opacity-100 translate-y-0 scale-100"
          leave-active-class="transition duration-100 ease-in"
          leave-from-class="opacity-100 translate-y-0 scale-100"
          leave-to-class="opacity-0 translate-y-1 scale-95"
        >
          <div
            v-if="engineMenuOpen"
            role="listbox"
            aria-label="搜索引擎"
            class="zen-os-menu absolute left-0 top-full mt-2 z-50 min-w-[9.5rem] p-1.5 rounded-xl border"
          >
            <button
              v-for="eng in searchEngines"
              :key="eng.id"
              type="button"
              role="option"
              :aria-selected="selectedEngine.id === eng.id"
              class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer text-left"
              :class="
                selectedEngine.id === eng.id
                  ? 'bg-accent text-foreground font-semibold'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              "
              @click="selectEngine(eng)"
            >
              <span class="truncate">{{ eng.name }}</span>
              <span
                v-if="selectedEngine.id === eng.id"
                class="size-1.5 rounded-full bg-foreground shrink-0"
              />
            </button>
          </div>
        </Transition>
      </div>

      <!-- Search Input -->
      <input
        ref="inputRef"
        v-model="modelValue"
        type="text"
        class="flex-1 min-w-0 bg-transparent px-2 text-[0.875rem] outline-none"
        :class="
          darkTextOnSurface
            ? 'text-zinc-900 placeholder:text-zinc-500/85'
            : 'text-white placeholder:text-white/60'
        "
        :placeholder="`使用 ${selectedEngine.name} 搜索，或输入关键词筛选书签...`"
        autocomplete="off"
        @keyup.enter="handleSearch"
        @keydown.esc="modelValue = ''"
      />

      <!-- Clear -->
      <button
        v-if="modelValue"
        type="button"
        class="size-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0"
        :class="darkTextOnSurface ? 'text-zinc-500 hover:text-zinc-900 hover:bg-black/5' : 'text-white/60 hover:text-white hover:bg-white/10'"
        title="清空"
        @click="modelValue = ''"
      >
        <X class="size-3.5" />
      </button>

      <!-- Command Palette Shortcut -->
      <button
        v-else
        type="button"
        class="hidden sm:inline-flex items-center gap-0.5 h-6 px-1.5 rounded-md text-[10px] font-mono transition-colors cursor-pointer shrink-0 mr-0.5"
        :class="
          darkTextOnSurface
            ? 'bg-black/[0.06] text-zinc-600 hover:text-zinc-900'
            : 'bg-white/[0.1] text-white/60 hover:text-white'
        "
        title="全局命令面板 (Ctrl/⌘ + K)"
        @click="emit('openCommandPalette')"
      >
        <Command class="size-2.5" />
        <span>K</span>
      </button>

      <!-- Submit -->
      <button
        type="button"
        class="size-8 sm:size-9 flex items-center justify-center transition-colors cursor-pointer shrink-0"
        :class="[
          searchStyle === 'pill' ? 'rounded-full' : 'rounded-xl',
          darkTextOnSurface
            ? 'text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.06]'
            : 'text-white/85 hover:text-white hover:bg-white/15',
        ]"
        :title="`使用 ${selectedEngine.name} 搜索`"
        @click="handleSearch"
      >
        <Search class="size-4" />
      </button>
    </div>
  </div>
</template>
