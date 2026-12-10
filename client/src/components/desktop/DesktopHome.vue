<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import {
  Image as ImageIcon,
  Blocks,
  Loader2,
  FolderOpen,
  Settings,
  LogIn,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Shuffle,
  Search,
  X,
  Plus,
  SlidersHorizontal,
  Check,
  Sparkles,
} from 'lucide-vue-next';
import WallpaperLayer from './WallpaperLayer.vue';
import DesktopClockWidget from '@/plugins/builtin/desktop-clock/Widget.vue';
import WidgetGrid from './WidgetGrid.vue';
import DesktopBookmarks from './DesktopBookmarks.vue';
import CategorySolidIcon from '@/components/CategorySolidIcon.vue';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useSiteStore } from '@/stores/site';
import { usePluginStore } from '@/stores/plugins';
import { useLongPress } from '@/composables/useLongPress';
import { useContextMenu } from '@/composables/useContextMenu';
import type { Bookmark, CategoryItem } from '@/types/bookmark';
import type { PluginOpenPayload } from '@/types/plugin-events';

const props = defineProps<{
  bookmarks: Bookmark[];
  categories: CategoryItem[];
  topCategories: CategoryItem[];
  loading: boolean;
  isLoggedIn: boolean;
  windowOpen?: boolean;
}>();

const searchQuery = defineModel<string>('searchQuery', { default: '' });

const emit = defineEmits<{
  openApp: [viewId: string, payload?: PluginOpenPayload];
  openAdmin: [];
  openLogin: [targetView?: string];
  openCommandPalette: [];
  openPluginStore: [];
  openWallpaperStudio: [];
  addBookmark: [];
  copyBookmark: [bm: Bookmark];
  editBookmark: [bm: Bookmark];
  deleteBookmark: [bm: Bookmark];
  reorderBookmarks: [items: Bookmark[]];
}>();

const wallpaperStore = useWallpaperStore();
const siteStore = useSiteStore();
const pluginStore = usePluginStore();

// ===== 每日一言（右上角清爽呈现，点击可切换） =====
const HITOKOTO_QUOTES = [
  '山高路远，看世界，也找自己。',
  '凡是过往，皆为序章；凡是未来，皆有可期。',
  '保持热爱，奔赴下一场山海。',
  '慢下来，灵魂才能跟上脚步。',
  '星光不问赶路人，时光不负有心人。',
  '于高山之巅，方见大河奔涌。',
  '心有静气，自有清风徐来。',
  '把复杂留给系统，把专注留给自己。',
  '日拱一卒，功不唐捐。',
  '风起于青萍之末，浪成于微澜之间。',
  '万物皆有裂痕，那是光照进来的地方。',
  '知行合一，方得始终。',
];
const quoteIndex = ref(Math.floor((Date.now() / 86_400_000) % HITOKOTO_QUOTES.length));
const currentQuote = computed(() => HITOKOTO_QUOTES[quoteIndex.value % HITOKOTO_QUOTES.length]);
function nextQuote() {
  quoteIndex.value = (quoteIndex.value + 1) % HITOKOTO_QUOTES.length;
}

const activeGroupId = ref<number | 'all'>('all');
const activeSubId = ref<number | null>(null);
const activePage = ref<0 | 1>(0);
const page1Ref = ref<HTMLElement | null>(null);
const page2Ref = ref<HTMLElement | null>(null);

const isLight = computed(() => wallpaperStore.isLightWallpaper);

// ===== Full-Screen Two-Page Auto-Snap Engine (Zero Half-Page States!) =====
let pageLockUntil = 0;
let wheelAccum = 0;
let wheelResetTimer: ReturnType<typeof setTimeout> | null = null;

function scrollToPage(page: 0 | 1) {
  if (page === activePage.value) return;
  if (wallpaperStore.cleanMode || searchQuery.value.trim()) {
    activePage.value = 0;
    return;
  }
  activePage.value = page;
  pageLockUntil = Date.now() + 560;
  wheelAccum = 0;
  if (page === 1) {
    nextTick(() => {
      if (page2Ref.value) page2Ref.value.scrollTop = 0;
      updateCatScrollArrows();
    });
  }
}

function isInsideInnerScrollable(target: HTMLElement | null, deltaY: number, pageEl: HTMLElement | null): boolean {
  let el = target;
  while (el && el !== pageEl && el !== document.body) {
    if (el.scrollHeight > el.clientHeight + 2) {
      const style = window.getComputedStyle(el);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        if (deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 2) return true;
        if (deltaY < 0 && el.scrollTop > 2) return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

function onDesktopWheel(e: WheelEvent) {
  if (props.windowOpen || wallpaperStore.cleanMode || searchQuery.value.trim()) return;
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.deltaY === 0) return;

  const now = Date.now();
  if (now < pageLockUntil) {
    e.preventDefault();
    return;
  }

  const wantsNext = activePage.value === 0 && e.deltaY > 0;
  const wantsPrev = activePage.value === 1 && e.deltaY < 0;
  if (!wantsNext && !wantsPrev) {
    wheelAccum = 0;
    return;
  }

  const pageEl = activePage.value === 0 ? page1Ref.value : page2Ref.value;
  if (!pageEl) return;

  const atBoundary = wantsNext
    ? pageEl.scrollTop + pageEl.clientHeight >= pageEl.scrollHeight - 6
    : pageEl.scrollTop <= 6;
  if (!atBoundary) {
    wheelAccum = 0;
    return;
  }

  if (document.querySelector('[role="dialog"]')) return;
  if (isInsideInnerScrollable(e.target as HTMLElement | null, e.deltaY, pageEl)) return;

  e.preventDefault();
  wheelAccum += e.deltaY;
  if (wheelResetTimer) clearTimeout(wheelResetTimer);
  wheelResetTimer = setTimeout(() => {
    wheelAccum = 0;
  }, 180);
  if (wantsNext && wheelAccum >= 26) {
    scrollToPage(1);
  } else if (wantsPrev && wheelAccum <= -26) {
    scrollToPage(0);
  }
}

// Mobile full-page swipe gesture
let swipeStartY = 0;
let swipeStartX = 0;
let swipeStartAtBoundary = false;

function onSwipeTouchStart(e: TouchEvent) {
  if (e.touches.length !== 1 || props.windowOpen || wallpaperStore.cleanMode || searchQuery.value.trim()) return;
  const pageEl = activePage.value === 0 ? page1Ref.value : page2Ref.value;
  if (!pageEl) return;
  swipeStartY = e.touches[0].clientY;
  swipeStartX = e.touches[0].clientX;
  swipeStartAtBoundary =
    activePage.value === 0
      ? pageEl.scrollTop + pageEl.clientHeight >= pageEl.scrollHeight - 8
      : pageEl.scrollTop <= 8;
}

function onSwipeTouchEnd(e: TouchEvent) {
  if (!swipeStartAtBoundary || e.changedTouches.length !== 1) return;
  const dy = e.changedTouches[0].clientY - swipeStartY;
  const dx = e.changedTouches[0].clientX - swipeStartX;
  if (Math.abs(dy) < 52 || Math.abs(dy) < Math.abs(dx) * 1.2) return;
  if (activePage.value === 0 && dy < -52) {
    scrollToPage(1);
  } else if (activePage.value === 1 && dy > 52) {
    scrollToPage(0);
  }
}

watch(searchQuery, (q) => {
  if (q.trim() && activePage.value !== 0) {
    activePage.value = 0;
  }
});

// ===== Scrollable Top-Level Category Bar on Page 2 =====
const catBarRef = ref<HTMLElement | null>(null);
const canScrollCatLeft = ref(false);
const canScrollCatRight = ref(false);
const page2Filter = ref('');

const catBarMaskStyle = computed(() => {
  if (canScrollCatLeft.value && canScrollCatRight.value) {
    const grad = 'linear-gradient(to right, transparent 0%, black 22px, black calc(100% - 22px), transparent 100%)';
    return { maskImage: grad, WebkitMaskImage: grad };
  }
  if (canScrollCatLeft.value) {
    const grad = 'linear-gradient(to right, transparent 0%, black 22px, black 100%)';
    return { maskImage: grad, WebkitMaskImage: grad };
  }
  if (canScrollCatRight.value) {
    const grad = 'linear-gradient(to right, black 0%, black calc(100% - 24px), transparent 100%)';
    return { maskImage: grad, WebkitMaskImage: grad };
  }
  return undefined;
});

function updateCatScrollArrows() {
  const el = catBarRef.value;
  if (!el) return;
  canScrollCatLeft.value = el.scrollLeft > 4;
  canScrollCatRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
}

function scrollCatBar(delta: number) {
  catBarRef.value?.scrollBy({ left: delta, behavior: 'smooth' });
}

function onCatBarWheel(e: WheelEvent) {
  const el = catBarRef.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    e.preventDefault();
    el.scrollLeft += e.deltaY;
    updateCatScrollArrows();
  }
}

watch(
  () => props.topCategories.length,
  () => nextTick(updateCatScrollArrows)
);

const subCategoriesByParent = computed(() => {
  const map = new Map<number, CategoryItem[]>();
  for (const c of props.categories) {
    if (c.parent_id) {
      let arr = map.get(c.parent_id);
      if (!arr) {
        arr = [];
        map.set(c.parent_id, arr);
      }
      arr.push(c);
    }
  }
  return map;
});

const currentSubCategories = computed(() => {
  if (activeGroupId.value === 'all') return [];
  return subCategoriesByParent.value.get(activeGroupId.value) || [];
});

watch(activeGroupId, () => {
  activeSubId.value = null;
});

const filteredSearchBookmarks = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return [];
  return props.bookmarks.filter(
    (b) =>
      (b.title && b.title.toLowerCase().includes(q)) ||
      (b.description && b.description.toLowerCase().includes(q)) ||
      (b.url && b.url.toLowerCase().includes(q))
  );
});

const activeGroupBookmarks = computed(() => {
  let list: Bookmark[];
  if (activeGroupId.value === 'all') {
    list = props.bookmarks;
  } else if (activeSubId.value) {
    list = props.bookmarks.filter((b) => b.category_id === activeSubId.value);
  } else {
    const subs = currentSubCategories.value;
    const ids = new Set<number>([activeGroupId.value, ...subs.map((s) => s.id)]);
    list = props.bookmarks.filter((b) => b.category_id != null && ids.has(b.category_id));
  }
  const q = page2Filter.value.trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (b) =>
      (b.title && b.title.toLowerCase().includes(q)) ||
      (b.description && b.description.toLowerCase().includes(q)) ||
      (b.url && b.url.toLowerCase().includes(q))
  );
});

const activeCategoryName = computed(() => {
  if (activeGroupId.value === 'all') return '全部书签';
  const cat = props.topCategories.find((c) => c.id === activeGroupId.value);
  return cat ? cat.name : '书签';
});

// Page 2 按分类清晰分组，告别杂乱平铺
const groupedPage2Sections = computed(() => {
  if (activeGroupId.value !== 'all') return [];
  const list = activeGroupBookmarks.value;
  const sections: Array<{ id: number | 'uncat'; name: string; icon?: string; items: Bookmark[] }> = [];
  const usedIds = new Set<number>();

  for (const cat of props.topCategories) {
    const subs = subCategoriesByParent.value.get(cat.id) || [];
    const catIds = new Set<number>([cat.id, ...subs.map((s) => s.id)]);
    const items = list.filter((b) => b.category_id != null && catIds.has(b.category_id));
    if (items.length > 0) {
      items.forEach((b) => usedIds.add(b.id));
      sections.push({ id: cat.id, name: cat.name, icon: cat.icon, items });
    }
  }
  const rest = list.filter((b) => !usedIds.has(b.id));
  if (rest.length > 0) {
    sections.push({ id: 'uncat', name: '未分类', items: rest });
  }
  return sections;
});

function selectGroup(groupId: number | 'all', ev?: Event) {
  activeGroupId.value = groupId;
  searchQuery.value = '';
  if (wallpaperStore.cleanMode) {
    wallpaperStore.cleanMode = false;
  }
  const btn = ev?.currentTarget as HTMLElement | undefined;
  btn?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
}

// ===== Desktop Canvas Right-Click & Mobile Long-Press Menu =====
const {
  isOpen: desktopMenuOpen,
  x: desktopMenuX,
  y: desktopMenuY,
  openAt: openDesktopMenuAt,
  close: closeDesktopMenu,
} = useContextMenu({ width: 204, height: 290 });

function openDesktopMenu(e: MouseEvent) {
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
    return;
  }
  e.preventDefault();
  openDesktopMenuAt(e.clientX, e.clientY);
}

// Mobile long-press on empty desktop background
const bgLongPress = useLongPress({
  delay: 520,
  moveThreshold: 10,
  shouldIgnore: (e) => {
    const target = e.target as HTMLElement | null;
    return Boolean(target?.closest('.widget-card-item, .bm-draggable-item, button, input, textarea, a'));
  },
  onLongPress: (x, y) => openDesktopMenuAt(x, y),
});
const clearBgLp = bgLongPress.cancel;
const onDesktopTouchStart = (e: TouchEvent) => bgLongPress.onTouchStart(e, undefined);
const onDesktopTouchMove = bgLongPress.onTouchMove;

function runDesktopAction(fn: () => void) {
  closeDesktopMenu();
  fn();
}

function onDesktopPageKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && pluginStore.editMode) {
    pluginStore.setEditMode(false);
    return;
  }
  if (props.windowOpen || wallpaperStore.cleanMode || searchQuery.value.trim()) return;
  if (document.querySelector('[role="dialog"]')) return;
  const active = document.activeElement as HTMLElement | null;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
  if (e.key === 'PageDown' && activePage.value === 0) {
    e.preventDefault();
    scrollToPage(1);
  } else if (e.key === 'PageUp' && activePage.value === 1) {
    e.preventDefault();
    scrollToPage(0);
  }
}

onMounted(() => {
  wallpaperStore.initRotation();
  window.addEventListener('resize', updateCatScrollArrows, { passive: true });
  window.addEventListener('keydown', onDesktopPageKeydown);
  nextTick(updateCatScrollArrows);
});

onUnmounted(() => {
  closeDesktopMenu();
  clearBgLp();
  if (wheelResetTimer) clearTimeout(wheelResetTimer);
  window.removeEventListener('resize', updateCatScrollArrows);
  window.removeEventListener('keydown', onDesktopPageKeydown);
});
</script>

<template>
  <div
    class="fixed inset-0 h-screen h-dvh w-full overflow-hidden"
    @contextmenu="openDesktopMenu"
    @wheel="onDesktopWheel"
    @touchstart.passive="(e) => { onDesktopTouchStart(e); onSwipeTouchStart(e); }"
    @touchmove.passive="onDesktopTouchMove"
    @touchend="(e) => { clearBgLp(); onSwipeTouchEnd(e); }"
    @touchcancel="clearBgLp"
  >
    <!-- Full-Bleed Immersive Wallpaper -->
    <WallpaperLayer />

    <!-- Borderless Airy Top Scrim on Page 2 to Keep Bare Top Controls Effortlessly Legible -->
    <div
      class="fixed top-0 inset-x-0 h-16 z-[15] pointer-events-none transition-opacity duration-300"
      :class="activePage === 1 && !wallpaperStore.cleanMode ? 'opacity-100' : 'opacity-0'"
      :style="
        isLight
          ? { background: 'linear-gradient(180deg, rgba(245,246,248,0.68) 0%, rgba(245,246,248,0) 100%)' }
          : { background: 'linear-gradient(180deg, rgba(8,10,14,0.58) 0%, rgba(8,10,14,0) 100%)' }
      "
      aria-hidden="true"
    />

    <!-- Minimal Bare Unboxed Top Header (No pill borders, no Plugin/Wallpaper buttons!) -->
    <nav
      class="fixed top-3.5 inset-x-4 sm:inset-x-7 z-20 flex items-center justify-between gap-2 pointer-events-none transition-all duration-300"
      :class="wallpaperStore.cleanMode ? 'opacity-0 -translate-y-4' : 'opacity-100'"
      aria-label="顶部导航"
    >
      <!-- Left: Bare Brand Logo + Title (No outer box/wrapper) -->
      <button
        type="button"
        class="pointer-events-auto inline-flex items-center gap-2 bg-transparent border-0 p-1 text-sm font-semibold tracking-tight transition-opacity hover:opacity-85 cursor-pointer select-none"
        :class="isLight ? 'text-zinc-900/90' : 'text-white/95 drop-shadow-[0_1px_8px_rgba(0,0,0,0.5)]'"
        @click="scrollToPage(0)"
      >
        <img
          v-if="siteStore.siteLogo"
          :src="siteStore.siteLogo"
          :alt="siteStore.siteName"
          class="size-5 object-contain rounded"
        />
        <span class="truncate max-w-[11rem]">{{ siteStore.siteName }}</span>
      </button>

      <!-- Right: Edit Mode Done Pill + Daily Quote (Hitokoto) -->
      <div class="pointer-events-auto flex items-center gap-2 min-w-0 max-w-[68%] sm:max-w-[55%]">
        <button
          v-if="pluginStore.editMode"
          type="button"
          class="h-7 px-3 rounded-full bg-primary text-primary-foreground text-xs font-semibold shadow-md inline-flex items-center gap-1 shrink-0 cursor-pointer hover:opacity-90 transition-opacity"
          @click="pluginStore.setEditMode(false)"
        >
          <Check class="size-3.5" />
          <span>完成编辑</span>
        </button>

        <button
          v-else
          type="button"
          class="inline-flex items-center gap-1.5 bg-transparent border-0 px-2 py-1 rounded-full text-[11px] sm:text-xs font-normal tracking-wide transition-opacity hover:opacity-100 cursor-pointer select-none min-w-0"
          :class="
            isLight
              ? 'text-zinc-800/80 hover:text-zinc-950'
              : 'text-white/80 hover:text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.5)]'
          "
          title="每日一言 · 点击切换下一句"
          @click="nextQuote"
        >
          <Sparkles class="size-3 shrink-0 opacity-75" />
          <span class="truncate">{{ currentQuote }}</span>
        </button>
      </div>
    </nav>

    <!-- Minimal Right-Edge Two-Page Indicator (Desktop) -->
    <div
      v-if="!wallpaperStore.cleanMode && !searchQuery.trim()"
      class="hidden md:flex fixed right-4 top-1/2 -translate-y-1/2 z-20 flex-col items-center gap-2.5 select-none"
      aria-label="页面切换指示"
    >
      <button
        type="button"
        class="rounded-full transition-all duration-200 cursor-pointer border-0 p-0"
        :class="[
          activePage === 0 ? 'w-2 h-6' : 'size-2 opacity-45 hover:opacity-80',
          isLight ? 'bg-zinc-900' : 'bg-white shadow-sm',
        ]"
        title="第一页：插件桌面"
        @click="scrollToPage(0)"
      />
      <button
        type="button"
        class="rounded-full transition-all duration-200 cursor-pointer border-0 p-0"
        :class="[
          activePage === 1 ? 'w-2 h-6' : 'size-2 opacity-45 hover:opacity-80',
          isLight ? 'bg-zinc-900' : 'bg-white shadow-sm',
        ]"
        title="第二页：网址导航"
        @click="scrollToPage(1)"
      />
    </div>

    <!-- OS Depth-Recessed Full-Viewport Two-Page Track (Always Snaps Cleanly Between Page 1 & Page 2) -->
    <div
      class="relative z-10 w-full h-full transition-[transform,opacity] duration-300 ease-out origin-center"
      :class="windowOpen ? 'scale-[0.986] opacity-90 pointer-events-none select-none' : 'scale-100 opacity-100'"
    >
      <div
        class="w-full h-full will-change-transform transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        :style="{ transform: `translate3d(0, ${activePage === 0 ? '0%' : '-100%'}, 0)` }"
      >
        <!-- ==================== PAGE 1: 全模块化插件桌面（时钟/搜索均为一等公民插件） ==================== -->
        <section
          ref="page1Ref"
          id="page-plugins"
          class="relative w-full h-full overflow-y-auto overscroll-contain flex flex-col"
        >
          <div
            class="w-full max-w-[92rem] mx-auto px-4 sm:px-6 lg:px-8 flex-1 flex flex-col"
            :class="wallpaperStore.cleanMode ? 'justify-center py-12' : 'pt-11 sm:pt-12 pb-5'"
          >
            <!-- Clean Wallpaper Mode: Only Clock -->
            <div v-if="wallpaperStore.cleanMode" class="w-full flex flex-col items-center">
              <DesktopClockWidget v-if="wallpaperStore.config.clockEnabled" size="full" />
            </div>

            <!-- Standard Modular Plugin Canvas -->
            <div v-else class="w-full flex-1 flex flex-col">
              <WidgetGrid
                v-if="wallpaperStore.config.showWidgets"
                v-model:search-query="searchQuery"
                :is-logged-in="isLoggedIn"
                @open-app="(v, payload) => emit('openApp', v, payload)"
                @open-login="(v) => emit('openLogin', v)"
                @open-plugin-store="emit('openPluginStore')"
                @open-command-palette="emit('openCommandPalette')"
              />

              <!-- Instant Bookmark Search Results Panel when Typing in Search Plugin -->
              <div v-if="searchQuery.trim()" class="mt-6 space-y-4">
                <div class="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  <span
                    class="text-xs font-semibold"
                    :class="isLight ? 'text-zinc-800' : 'text-white/90 drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]'"
                  >
                    站内书签匹配
                  </span>
                  <span
                    class="text-[11px] font-mono"
                    :class="isLight ? 'text-zinc-600' : 'text-white/60'"
                  >
                    ({{ filteredSearchBookmarks.length }})
                  </span>
                </div>

                <DesktopBookmarks
                  v-if="filteredSearchBookmarks.length > 0"
                  :bookmarks="filteredSearchBookmarks"
                  :is-logged-in="isLoggedIn"
                  @copy="(bm) => emit('copyBookmark', bm)"
                  @edit="(bm) => emit('editBookmark', bm)"
                  @delete="(bm) => emit('deleteBookmark', bm)"
                  @reorder="(items) => emit('reorderBookmarks', items)"
                />
                <div v-else class="py-10 flex flex-col items-center justify-center text-center">
                  <FolderOpen class="size-8 mb-2 stroke-[1.5]" :class="isLight ? 'text-zinc-500/70' : 'text-white/50'" />
                  <p class="text-xs m-0" :class="isLight ? 'text-zinc-600' : 'text-white/70'">
                    站内暂无匹配书签，按 Enter 直接使用搜索引擎检索
                  </p>
                </div>
              </div>

              <!-- Bottom Scroll-to-Navigation Prompt -->
              <div v-if="!searchQuery.trim()" class="mt-auto pt-4 flex flex-col items-center justify-center gap-2 select-none">
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full backdrop-blur-md text-xs font-medium transition-all cursor-pointer border-0 hover:translate-y-0.5"
                  :class="
                    isLight
                      ? 'bg-white/65 hover:bg-white/85 text-zinc-800 shadow-xs'
                      : 'bg-white/[0.08] hover:bg-white/[0.15] text-white/80'
                  "
                  @click="scrollToPage(1)"
                >
                  <span>下滑查看网址导航</span>
                  <ChevronDown class="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- ==================== PAGE 2: 网址导航书签页 ==================== -->
        <section
          v-if="!wallpaperStore.cleanMode"
          id="page-bookmarks"
          class="relative w-full h-full overflow-hidden flex flex-col pt-12 sm:pt-14"
        >
          <!-- Page 2 Fixed Non-Overlapping Category Strip -->
          <div class="shrink-0 w-full max-w-[92rem] mx-auto px-4 sm:px-6 lg:px-8 pt-2 pb-3 space-y-2 z-[15]">
            <div class="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <!-- Back to Page 1 -->
            <button
              type="button"
              class="size-8 rounded-full backdrop-blur-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              :style="{
                backgroundColor: 'var(--zen-glass-bg)',
                borderColor: 'var(--zen-glass-border)',
              }"
              :class="isLight ? 'text-zinc-800 hover:bg-white' : 'text-white/90 hover:text-white'"
              title="返回插件桌面"
              @click="scrollToPage(0)"
            >
              <ChevronUp class="size-4" />
            </button>

            <!-- Horizontally Scrollable Top-Level Categories (Non-overlapping Inline Scroll Arrows) -->
            <div class="flex-1 min-w-0 flex items-center gap-1.5">
              <button
                v-if="canScrollCatLeft"
                type="button"
                class="hidden sm:flex size-7 rounded-full backdrop-blur-xl border items-center justify-center shrink-0 cursor-pointer shadow-sm transition-colors"
                :style="{ backgroundColor: 'var(--zen-glass-bg)', borderColor: 'var(--zen-glass-border)' }"
                :class="isLight ? 'text-zinc-800 hover:bg-white' : 'text-white/90 hover:text-white'"
                title="向左滑动分类"
                @click="scrollCatBar(-220)"
              >
                <ChevronLeft class="size-3.5" />
              </button>

              <div
                ref="catBarRef"
                class="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto scroll-smooth touch-pan-x scrollbar-none py-1"
                :style="catBarMaskStyle"
                @scroll.passive="updateCatScrollArrows"
                @wheel="onCatBarWheel"
              >
                <button
                  type="button"
                  class="h-8 px-3.5 rounded-full text-xs font-medium transition-all cursor-pointer shrink-0 backdrop-blur-xl border"
                  :class="
                    activeGroupId === 'all'
                      ? isLight
                        ? 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                        : 'bg-white text-zinc-950 border-white shadow-sm'
                      : isLight
                        ? 'text-zinc-800 hover:bg-white/80'
                        : 'text-white/85 hover:text-white'
                  "
                  :style="
                    activeGroupId !== 'all'
                      ? { backgroundColor: 'var(--zen-glass-bg)', borderColor: 'var(--zen-glass-border)' }
                      : undefined
                  "
                  @click="selectGroup('all', $event)"
                >
                  全部
                </button>

                <button
                  v-for="cat in topCategories"
                  :key="cat.id"
                  type="button"
                  class="h-8 px-3.5 rounded-full text-xs font-medium transition-all cursor-pointer shrink-0 backdrop-blur-xl border inline-flex items-center gap-1.5"
                  :class="
                    activeGroupId === cat.id
                      ? isLight
                        ? 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                        : 'bg-white text-zinc-950 border-white shadow-sm'
                      : isLight
                        ? 'text-zinc-800 hover:bg-white/80'
                        : 'text-white/85 hover:text-white'
                  "
                  :style="
                    activeGroupId !== cat.id
                      ? { backgroundColor: 'var(--zen-glass-bg)', borderColor: 'var(--zen-glass-border)' }
                      : undefined
                  "
                  @click="selectGroup(cat.id, $event)"
                >
                  <CategorySolidIcon :icon="cat.icon" class="size-3.5" />
                  <span>{{ cat.name }}</span>
                </button>
              </div>

              <button
                v-if="canScrollCatRight"
                type="button"
                class="hidden sm:flex size-7 rounded-full backdrop-blur-xl border items-center justify-center shrink-0 cursor-pointer shadow-sm transition-colors"
                :style="{ backgroundColor: 'var(--zen-glass-bg)', borderColor: 'var(--zen-glass-border)' }"
                :class="isLight ? 'text-zinc-800 hover:bg-white' : 'text-white/90 hover:text-white'"
                title="向右滑动查看更多分类"
                @click="scrollCatBar(220)"
              >
                <ChevronRight class="size-3.5" />
              </button>
            </div>

            <!-- Inline Bookmark Filter (Page 2) -->
            <div
              class="order-last sm:order-none w-full sm:w-44 focus-within:sm:w-52 h-8 rounded-full backdrop-blur-xl border px-2.5 flex items-center gap-1.5 shrink-0 transition-all"
              :style="{
                backgroundColor: 'var(--zen-glass-bg)',
                borderColor: 'var(--zen-glass-border)',
              }"
              :class="isLight ? 'text-zinc-800' : 'text-white/90'"
            >
              <Search class="size-3.5 shrink-0 opacity-65" />
              <input
                v-model="page2Filter"
                type="text"
                placeholder="筛选书签..."
                class="flex-1 min-w-0 bg-transparent text-xs outline-none"
                :class="isLight ? 'placeholder:text-zinc-500' : 'placeholder:text-white/55'"
              />
              <button
                v-if="page2Filter"
                type="button"
                class="size-4 rounded-full flex items-center justify-center opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                title="清空筛选"
                @click="page2Filter = ''"
              >
                <X class="size-3" />
              </button>
            </div>

            <!-- Quick Add Bookmark (Admin) -->
            <button
              v-if="isLoggedIn"
              type="button"
              class="h-8 px-3 rounded-full text-xs font-medium backdrop-blur-xl border transition-colors inline-flex items-center gap-1 shrink-0 cursor-pointer"
              :style="{
                backgroundColor: 'var(--zen-glass-bg)',
                borderColor: 'var(--zen-glass-border)',
              }"
              :class="isLight ? 'text-zinc-800 hover:bg-white' : 'text-white/90 hover:text-white'"
              @click="emit('addBookmark')"
            >
              <Plus class="size-3.5" />
              <span class="hidden sm:inline">新增书签</span>
            </button>
          </div>

          <!-- Subcategory Filter Pills -->
          <div
            v-if="currentSubCategories.length > 0"
            class="flex items-center gap-1.5 overflow-x-auto scrollbar-none pl-10"
          >
            <button
              type="button"
              class="h-6 px-2.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer shrink-0"
              :class="
                activeSubId === null
                  ? isLight
                    ? 'bg-zinc-900/15 text-zinc-900 font-semibold'
                    : 'bg-white/20 text-white font-semibold'
                  : isLight
                    ? 'text-zinc-600 hover:bg-black/5'
                    : 'text-white/60 hover:bg-white/10'
              "
              @click="activeSubId = null"
            >
              全部 · {{ activeCategoryName }}
            </button>
            <button
              v-for="sub in currentSubCategories"
              :key="sub.id"
              type="button"
              class="h-6 px-2.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer shrink-0"
              :class="
                activeSubId === sub.id
                  ? isLight
                    ? 'bg-zinc-900/15 text-zinc-900 font-semibold'
                    : 'bg-white/20 text-white font-semibold'
                  : isLight
                    ? 'text-zinc-600 hover:bg-black/5'
                    : 'text-white/60 hover:bg-white/10'
              "
              @click="activeSubId = sub.id"
            >
              {{ sub.name }}
            </button>
          </div>
          </div>

          <!-- Scrollable Bookmarks Viewport (Zero overlap with category strip) -->
          <div ref="page2Ref" class="flex-1 min-h-0 overflow-y-auto overscroll-contain">
            <div class="w-full max-w-[92rem] mx-auto px-4 sm:px-6 lg:px-8 pt-2 pb-12 min-h-full flex flex-col">
              <!-- Bookmarks Grid -->
              <div v-if="loading" class="py-16 flex flex-col items-center justify-center gap-2">
                <Loader2 class="size-6 animate-spin" :class="isLight ? 'text-zinc-700' : 'text-white/80'" />
                <span class="text-xs" :class="isLight ? 'text-zinc-600' : 'text-white/70'">正在加载书签...</span>
              </div>

              <!-- 全部视图：按分类结构化分区展示，清爽明了 -->
              <div v-else-if="activeGroupId === 'all' && groupedPage2Sections.length > 0" class="space-y-6">
                <section
                  v-for="sec in groupedPage2Sections"
                  :key="sec.id"
                  class="rounded-3xl border p-4 sm:p-5 backdrop-blur-2xl space-y-3.5"
                  :class="
                    isLight
                      ? 'bg-white/65 border-black/[0.06] shadow-sm'
                      : 'bg-zinc-950/45 border-white/[0.09] shadow-lg'
                  "
                >
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2 min-w-0">
                      <span
                        class="size-6 rounded-lg flex items-center justify-center shrink-0"
                        :class="isLight ? 'bg-zinc-900/10 text-zinc-800' : 'bg-white/12 text-white'"
                      >
                        <CategorySolidIcon v-if="sec.icon" :icon="sec.icon" class="size-3.5" />
                        <FolderOpen v-else class="size-3.5" />
                      </span>
                      <h3
                        class="text-sm font-semibold tracking-tight truncate m-0"
                        :class="isLight ? 'text-zinc-900' : 'text-white'"
                      >
                        {{ sec.name }}
                      </h3>
                      <span
                        class="text-[11px] font-mono px-1.5 py-0.5 rounded-full"
                        :class="isLight ? 'bg-black/[0.06] text-zinc-600' : 'bg-white/10 text-white/70'"
                      >
                        {{ sec.items.length }}
                      </span>
                    </div>
                    <button
                      v-if="sec.id !== 'uncat'"
                      type="button"
                      class="text-[11px] font-medium px-2.5 py-1 rounded-full transition-colors cursor-pointer bg-transparent border-0"
                      :class="isLight ? 'text-zinc-600 hover:bg-black/[0.06] hover:text-zinc-900' : 'text-white/70 hover:bg-white/10 hover:text-white'"
                      @click="selectGroup(sec.id as number)"
                    >
                      仅看此分类
                    </button>
                  </div>

                  <DesktopBookmarks
                    :bookmarks="sec.items"
                    :is-logged-in="isLoggedIn"
                    :show-add-tile="false"
                    @copy="(bm) => emit('copyBookmark', bm)"
                    @edit="(bm) => emit('editBookmark', bm)"
                    @delete="(bm) => emit('deleteBookmark', bm)"
                    @reorder="(items) => emit('reorderBookmarks', items)"
                    @add-bookmark="emit('addBookmark')"
                  />
                </section>
              </div>

              <!-- 单分类视图 -->
              <section
                v-else
                class="rounded-3xl border p-4 sm:p-5 backdrop-blur-2xl"
                :class="
                  isLight
                    ? 'bg-white/65 border-black/[0.06] shadow-sm'
                    : 'bg-zinc-950/45 border-white/[0.09] shadow-lg'
                "
              >
                <DesktopBookmarks
                  :bookmarks="activeGroupBookmarks"
                  :is-logged-in="isLoggedIn"
                  :show-add-tile="true"
                  @copy="(bm) => emit('copyBookmark', bm)"
                  @edit="(bm) => emit('editBookmark', bm)"
                  @delete="(bm) => emit('deleteBookmark', bm)"
                  @reorder="(items) => emit('reorderBookmarks', items)"
                  @add-bookmark="emit('addBookmark')"
                />
              </section>

              <!-- Subtle Footer -->
              <footer class="mt-auto pt-12 pb-2 text-center select-none">
                <p
                  class="m-0 text-[11px] flex items-center justify-center gap-2 flex-wrap"
                  :class="isLight ? 'text-zinc-600/75' : 'text-white/50'"
                >
                  <span>{{ siteStore.siteName }}</span>
                  <span>·</span>
                  <span>右键桌面或长按插件可管理模块、壁纸与样式</span>
                </p>
              </footer>
            </div>
          </div>
        </section>
      </div>
    </div>

    <!-- Desktop Empty-Space Right-Click / Mobile Long-Press Context Menu -->
    <Teleport to="body">
      <Transition name="zen-menu-pop">
      <div
        v-if="desktopMenuOpen"
        class="zen-os-menu fixed z-50 w-56 rounded-xl border p-1.5 text-popover-foreground select-none"
        :style="{ left: `${desktopMenuX}px`, top: `${desktopMenuY}px` }"
        @click.stop
        @contextmenu.prevent
      >

        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="runDesktopAction(() => pluginStore.toggleEditMode())"
        >
          <SlidersHorizontal class="size-3.5 text-muted-foreground" />
          <span>{{ pluginStore.editMode ? '退出编辑模式' : '编辑桌面布局' }}</span>
        </button>

        <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />

        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="runDesktopAction(() => emit('openPluginStore'))"
        >
          <Blocks class="size-3.5 text-muted-foreground" />
          <span>插件中心</span>
        </button>

        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="runDesktopAction(() => emit('openWallpaperStudio'))"
        >
          <ImageIcon class="size-3.5 text-muted-foreground" />
          <span>壁纸中心</span>
        </button>

        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="runDesktopAction(() => wallpaperStore.rotateWallpaper(true))"
        >
          <Shuffle class="size-3.5 text-muted-foreground" />
          <span>随机换一张壁纸</span>
        </button>

        <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />

        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="runDesktopAction(() => (isLoggedIn ? emit('addBookmark') : emit('openLogin', 'admin')))"
        >
          <BookmarkPlus class="size-3.5 text-muted-foreground" />
          <span>添加网址书签</span>
        </button>

        <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />

        <button
          type="button"
          class="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="runDesktopAction(() => (isLoggedIn ? emit('openAdmin') : emit('openLogin', 'admin')))"
        >
          <span class="flex items-center gap-2">
            <Settings v-if="isLoggedIn" class="size-3.5 text-muted-foreground" />
            <LogIn v-else class="size-3.5 text-muted-foreground" />
            <span>{{ isLoggedIn ? '系统设置' : '管理员登录' }}</span>
          </span>
          <kbd v-if="isLoggedIn" class="text-[10px] font-mono text-muted-foreground/75">⌘,</kbd>
        </button>
      </div>
      </Transition>
    </Teleport>
  </div>
</template>
