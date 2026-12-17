<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Search, X, ChevronDown, Command, Settings, Clock, Trash2 } from 'lucide-vue-next';
import SearchEngineIcon from './SearchEngineIcon.vue';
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
  openSettings: [];
}>();

const siteStore = useSiteStore();
const wallpaperStore = useWallpaperStore();

const ENGINE_ACTIVE_KEY = 'zenlink_search_hero_engine';
const SEARCH_HISTORY_KEY = 'zenlink_search_history_v1';
const SEARCH_HISTORY_MAX = 6;

function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, SEARCH_HISTORY_MAX);
  } catch {
    return [];
  }
}

const searchBoxRef = ref<HTMLElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const engineMenuOpen = ref(false);
const menuWrapperRef = ref<HTMLElement | null>(null);
const menuDropdownRef = ref<HTMLElement | null>(null);
const menuCoords = ref<{ left: number; top: number }>({ left: 0, top: 0 });
const searchHistory = ref<string[]>(loadSearchHistory());
const historyOpen = ref(false);
const historyDropdownRef = ref<HTMLElement | null>(null);
const historyCoords = ref<{ left: number; top: number; width: number }>({ left: 0, top: 0, width: 320 });
const historyActiveIdx = ref(-1);
const isNarrow = ref(typeof window !== 'undefined' ? window.innerWidth < 640 : false);

function persistSearchHistory() {
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(searchHistory.value));
  } catch {}
}

function recordSearchHistory(term: string) {
  const clean = term.trim();
  if (!clean || clean.length > 120) return;
  const lower = clean.toLowerCase();
  searchHistory.value = [
    clean,
    ...searchHistory.value.filter((item) => item.toLowerCase() !== lower),
  ].slice(0, SEARCH_HISTORY_MAX);
  persistSearchHistory();
}

function removeHistoryItem(term: string) {
  searchHistory.value = searchHistory.value.filter((item) => item !== term);
  persistSearchHistory();
  if (searchHistory.value.length === 0) {
    historyOpen.value = false;
  }
  historyActiveIdx.value = -1;
}

function clearSearchHistory() {
  searchHistory.value = [];
  persistSearchHistory();
  historyOpen.value = false;
  historyActiveIdx.value = -1;
}

function updateHistoryCoords() {
  const el = searchBoxRef.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const width = Math.min(rect.width, window.innerWidth - 16);
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  historyCoords.value = {
    left,
    top: rect.bottom + 8,
    width,
  };
}

function openHistoryDropdown() {
  if (engineMenuOpen.value || modelValue.value.trim() || searchHistory.value.length === 0) {
    historyOpen.value = false;
    return;
  }
  updateHistoryCoords();
  historyActiveIdx.value = -1;
  historyOpen.value = true;
}

function closeHistoryDropdown() {
  if (historyOpen.value) {
    historyOpen.value = false;
    historyActiveIdx.value = -1;
  }
}

function handleViewportResize() {
  isNarrow.value = window.innerWidth < 640;
  closeEngineMenu();
  closeHistoryDropdown();
}

const searchPlaceholder = computed(() =>
  isNarrow.value
    ? `${selectedEngine.value.name}搜索或筛选书签...`
    : `使用 ${selectedEngine.value.name} 搜索，或输入关键词筛选书签...`
);

function updateMenuCoords() {
  const el = menuWrapperRef.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const menuW = 160;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
  menuCoords.value = {
    left,
    top: rect.bottom + 8,
  };
}

function toggleEngineMenu() {
  if (engineMenuOpen.value) {
    engineMenuOpen.value = false;
    return;
  }
  closeHistoryDropdown();
  updateMenuCoords();
  engineMenuOpen.value = true;
}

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
    let hasUserChoice = false;
    try {
      hasUserChoice = Boolean(localStorage.getItem(ENGINE_ACTIVE_KEY));
    } catch {}
    if (!hasUserChoice && next && searchEngines.value.some((e) => e.id === next)) {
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

function cycleSearchEngine(delta = 1) {
  const list = searchEngines.value;
  if (list.length <= 1) return;
  const idx = list.findIndex((e) => e.id === selectedEngineId.value);
  const next = list[(idx + delta + list.length) % list.length];
  if (next) selectEngine(next);
}

function buildEngineUrl(template: string, query: string): string {
  const encoded = encodeURIComponent(query);
  if (template.includes('{q}')) return template.replace(/\{q\}/g, encoded);
  return template + encoded;
}

function handleSearch(explicitQuery?: string) {
  const q = (explicitQuery ?? modelValue.value).trim();
  if (!q) return;
  recordSearchHistory(q);
  closeHistoryDropdown();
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

function selectHistoryItem(term: string) {
  modelValue.value = term;
  handleSearch(term);
}

function handleInputKeydown(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (e.key === 'Tab') {
    e.preventDefault();
    cycleSearchEngine(e.shiftKey ? -1 : 1);
    return;
  }
  if (e.key === 'Escape') {
    if (historyOpen.value) {
      closeHistoryDropdown();
      return;
    }
    if (modelValue.value) {
      modelValue.value = '';
    } else {
      inputRef.value?.blur();
    }
    return;
  }
  if (historyOpen.value && searchHistory.value.length > 0) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      historyActiveIdx.value = (historyActiveIdx.value + 1) % searchHistory.value.length;
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      historyActiveIdx.value =
        historyActiveIdx.value <= 0 ? searchHistory.value.length - 1 : historyActiveIdx.value - 1;
      return;
    }
    if (e.key === 'Enter' && historyActiveIdx.value >= 0) {
      e.preventDefault();
      const picked = searchHistory.value[historyActiveIdx.value];
      if (picked) selectHistoryItem(picked);
      return;
    }
  }
  if (e.key === 'Enter') {
    handleSearch();
  }
}

function handleDocClick(e: MouseEvent) {
  const target = e.target as Node | null;
  if (engineMenuOpen.value) {
    if (!menuWrapperRef.value?.contains(target) && !menuDropdownRef.value?.contains(target)) {
      engineMenuOpen.value = false;
    }
  }
  if (historyOpen.value) {
    if (!searchBoxRef.value?.contains(target) && !historyDropdownRef.value?.contains(target)) {
      closeHistoryDropdown();
    }
  }
}

function closeEngineMenu() {
  if (engineMenuOpen.value) {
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
    !e.isComposing &&
    !wallpaperStore.cleanMode &&
    !document.querySelector('[role="dialog"], [data-zen-window-shell="true"]') &&
    document.activeElement?.tagName !== 'INPUT' &&
    document.activeElement?.tagName !== 'TEXTAREA' &&
    !(document.activeElement as HTMLElement)?.isContentEditable
  ) {
    e.preventDefault();
    e.stopPropagation();
    requestAnimationFrame(() => {
      inputRef.value?.focus();
    });
  }
}

function handleOverlayScroll() {
  closeEngineMenu();
  closeHistoryDropdown();
}

function attachOverlayListeners() {
  document.addEventListener('click', handleDocClick);
  window.addEventListener('scroll', handleOverlayScroll, { capture: true, passive: true });
}

function detachOverlayListeners() {
  document.removeEventListener('click', handleDocClick);
  window.removeEventListener('scroll', handleOverlayScroll, true);
}

watch(
  () => engineMenuOpen.value || historyOpen.value,
  (anyOpen) => {
    if (anyOpen) attachOverlayListeners();
    else detachOverlayListeners();
  }
);

watch(modelValue, (val) => {
  if (val.trim()) {
    closeHistoryDropdown();
  } else if (document.activeElement === inputRef.value && searchHistory.value.length > 0) {
    openHistoryDropdown();
  }
});

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('resize', handleViewportResize, { passive: true });
});

onUnmounted(() => {
  detachOverlayListeners();
  window.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('resize', handleViewportResize);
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
      return 'max-w-[42rem]';
    case 'normal':
    default:
      return 'max-w-[36rem]';
  }
});

const containerClass = computed(() => {
  if (props.borderless) {
    const radius = searchStyle.value === 'pill' ? 'rounded-full px-2.5' : 'rounded-2xl px-2';
    return isLight.value
      ? `${radius} border border-white/60 bg-white/65 focus-within:bg-white/85 shadow-sm backdrop-blur-xl`
      : `${radius} border-0 bg-white/[0.08] focus-within:bg-white/[0.14] backdrop-blur-md`;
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
      ref="searchBoxRef"
      class="w-full h-12 sm:h-[3.25rem] flex items-center gap-1.5 transition-all duration-200"
      :class="containerClass"
    >
      <!-- Engine Picker -->
      <div ref="menuWrapperRef" class="relative shrink-0">
        <button
          type="button"
          :aria-expanded="engineMenuOpen"
          aria-haspopup="listbox"
          aria-label="切换搜索引擎"
          class="h-8 sm:h-9 px-1.5 flex items-center gap-0.5 text-xs font-medium bg-transparent transition-all active:scale-95 hover:opacity-80 cursor-pointer"
          :class="darkTextOnSurface ? 'text-zinc-800' : 'text-white/90'"
          :title="`切换搜索引擎 (${selectedEngine.name}) · 输入时按 Tab 快捷切换`"
          @click.stop="toggleEngineMenu"
        >
          <SearchEngineIcon :engine-id="selectedEngine.id" :engine-url="selectedEngine.url" />
          <ChevronDown class="size-3 opacity-70 transition-transform duration-150" :class="{ 'rotate-180': engineMenuOpen }" />
        </button>

        <Teleport to="body">
          <Transition name="zen-menu-pop">
            <div
              v-if="engineMenuOpen"
              ref="menuDropdownRef"
              role="listbox"
              aria-label="搜索引擎"
              class="zen-os-menu fixed z-[70] min-w-[10.5rem] p-1.5 rounded-xl border text-popover-foreground"
              :style="{ left: `${menuCoords.left}px`, top: `${menuCoords.top}px` }"
              @click.stop
            >
              <button
                v-for="eng in searchEngines"
                :key="eng.id"
                type="button"
                role="option"
                :aria-selected="selectedEngine.id === eng.id"
                class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-all active:scale-[0.98] cursor-pointer text-left"
                :class="
                  selectedEngine.id === eng.id
                    ? 'bg-primary text-primary-foreground font-semibold'
                    : 'text-foreground/85 hover:bg-foreground/[0.07]'
                "
                @click="selectEngine(eng)"
              >
                <span class="flex items-center gap-2 min-w-0">
                  <SearchEngineIcon :engine-id="eng.id" :engine-url="eng.url" />
                  <span class="truncate">{{ eng.name }}</span>
                </span>
                <span
                  v-if="selectedEngine.id === eng.id"
                  class="size-1.5 rounded-full bg-primary-foreground shrink-0"
                />
              </button>
              <div class="my-1 border-t border-border/60" />
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
                @click="closeEngineMenu(); emit('openSettings')"
              >
                <Settings class="size-3.5 shrink-0" />
                <span>管理搜索引擎</span>
              </button>
            </div>
          </Transition>
        </Teleport>
      </div>

      <!-- Search Input (Tab / Shift+Tab cycles search engine) -->
      <input
        ref="inputRef"
        v-model="modelValue"
        type="text"
        aria-label="搜索或筛选书签"
        class="flex-1 min-w-0 bg-transparent px-2 text-[0.875rem] outline-none"
        :class="
          darkTextOnSurface
            ? 'text-zinc-900 placeholder:text-zinc-600/85'
            : 'text-white placeholder:text-white/60'
        "
        :placeholder="searchPlaceholder"
        autocomplete="off"
        @focus="openHistoryDropdown"
        @click="openHistoryDropdown"
        @keydown="handleInputKeydown"
      />

      <!-- Clear -->
      <button
        v-if="modelValue"
        type="button"
        aria-label="清空搜索"
        class="size-7 rounded-lg flex items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0"
        :class="darkTextOnSurface ? 'text-zinc-500 hover:text-zinc-900 hover:bg-black/5' : 'text-white/60 hover:text-white hover:bg-white/10'"
        title="清空"
        @click.stop="modelValue = ''; inputRef?.focus(); openHistoryDropdown()"
      >
        <X class="size-3.5" />
      </button>

      <!-- Command Palette Shortcut -->
      <button
        v-else
        type="button"
        aria-label="打开全局命令面板"
        class="hidden sm:inline-flex items-center gap-0.5 h-6 px-1.5 rounded-md text-[10px] font-mono transition-all active:scale-95 cursor-pointer shrink-0 mr-0.5"
        :class="
          darkTextOnSurface
            ? 'bg-black/[0.07] text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.11]'
            : 'bg-white/[0.1] text-white/60 hover:text-white hover:bg-white/[0.16]'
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
        aria-label="执行搜索"
        class="size-8 sm:size-9 flex items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0"
        :class="[
          searchStyle === 'pill' ? 'rounded-full' : 'rounded-xl',
          darkTextOnSurface
            ? 'text-zinc-700 hover:text-zinc-950 hover:bg-black/[0.06]'
            : 'text-white/85 hover:text-white hover:bg-white/15',
        ]"
        :title="`使用 ${selectedEngine.name} 搜索`"
        @click="handleSearch()"
      >
        <Search class="size-4" />
      </button>
    </div>

    <!-- Recent Search History Dropdown -->
    <Teleport to="body">
      <Transition name="zen-menu-pop">
        <div
          v-if="historyOpen && searchHistory.length > 0"
          ref="historyDropdownRef"
          role="listbox"
          aria-label="最近搜索历史"
          class="zen-os-menu fixed z-[68] p-1.5 rounded-2xl border text-popover-foreground"
          :style="{
            left: `${historyCoords.left}px`,
            top: `${historyCoords.top}px`,
            width: `${historyCoords.width}px`,
          }"
          @mousedown.prevent
        >
          <div class="flex items-center justify-between px-2.5 pt-1 pb-1.5">
            <span class="text-[11px] font-medium text-muted-foreground">最近搜索</span>
            <button
              type="button"
              class="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              @click="clearSearchHistory"
            >
              <Trash2 class="size-3" />
              <span>清空</span>
            </button>
          </div>
          <div class="space-y-0.5">
            <div
              v-for="(item, idx) in searchHistory"
              :key="item"
              role="option"
              :aria-selected="historyActiveIdx === idx"
              class="group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer"
              :class="
                historyActiveIdx === idx
                  ? 'bg-primary text-primary-foreground font-medium'
                  : 'text-foreground/90 hover:bg-foreground/[0.07]'
              "
              @mouseenter="historyActiveIdx = idx"
              @click="selectHistoryItem(item)"
            >
              <span class="flex items-center gap-2 min-w-0">
                <Clock
                  class="size-3.5 shrink-0"
                  :class="historyActiveIdx === idx ? 'text-primary-foreground/80' : 'text-muted-foreground'"
                />
                <span class="truncate">{{ item }}</span>
              </span>
              <button
                type="button"
                aria-label="移除该记录"
                class="size-5 rounded-md flex items-center justify-center opacity-60 hover:opacity-100 transition-opacity cursor-pointer shrink-0"
                :class="
                  historyActiveIdx === idx
                    ? 'hover:bg-white/20 text-primary-foreground'
                    : 'hover:bg-foreground/10 text-muted-foreground hover:text-foreground'
                "
                @click.stop="removeHistoryItem(item)"
              >
                <X class="size-3" />
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
