<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick, defineAsyncComponent, type Component } from 'vue';
import {
  Home,
  Image as ImageIcon,
  Blocks,
  Loader2,
  FolderOpen,
  FolderPlus,
  Settings,
  CircleUserRound,
  BookmarkPlus,
  Plus,
  SlidersHorizontal,
  Check,
  Sparkles,
  Search,
  LayoutGrid,
  Smartphone,
  Tablet,
  Monitor,
  Maximize2,
  RotateCcw,
  AlertTriangle,
} from 'lucide-vue-next';
import WallpaperLayer from './WallpaperLayer.vue';
import DesktopClockWidget from '@/plugins/builtin/desktop-clock/Widget.vue';
import WidgetGrid from './WidgetGrid.vue';
import DesktopBookmarks from './DesktopBookmarks.vue';
import CategorySolidIcon from '@/components/CategorySolidIcon.vue';
import { useWallpaperStore } from '@/stores/wallpaper';
const IosControlCenter = defineAsyncComponent(() => import('./IosControlCenter.vue'));
import { useSiteStore } from '@/stores/site';
import { usePluginStore, EDIT_PREVIEW_DEVICES, type EditPreviewDevice } from '@/stores/plugins';
import {
  getEditPreviewDeviceMeta,
  computePreviewViewportLayout,
  summarizePreviewLayout,
} from '@/utils/edit-preview-helpers';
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
  recentViews?: string[];
}>();

const searchQuery = defineModel<string>('searchQuery', { default: '' });

const emit = defineEmits<{
  openApp: [viewId: string, payload?: PluginOpenPayload];
  openAdmin: [];
  openLogin: [targetView?: string];
  openCommandPalette: [];
  openShortcuts: [];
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

const isLight = computed(() => wallpaperStore.isLightWallpaper);
const isLightCanvas = computed(() => wallpaperStore.isLightCanvas);
const projectLogoSrc = computed(() => siteStore.siteLogo || '/favicon.svg');
const controlCenterOpen = ref(false);
const controlCenterMounted = ref(false);

// ===== Multi-Device Edit Preview State & Scaling =====
const PREVIEW_DEVICE_ICONS: Record<EditPreviewDevice, Component> = {
  auto: LayoutGrid,
  mobile: Smartphone,
  tablet: Tablet,
  desktop: Monitor,
  '2k': Maximize2,
};

const previewHostRef = ref<HTMLElement | null>(null);
const previewFrameRef = ref<HTMLElement | null>(null);
const previewHostWidth = ref(0);
const previewFrameHeight = ref(0);
let previewHostObserver: ResizeObserver | null = null;
let previewFrameObserver: ResizeObserver | null = null;

const isDevicePreview = computed(
  () => pluginStore.editMode && pluginStore.previewDevice !== 'auto'
);
const activePreviewMeta = computed(() =>
  getEditPreviewDeviceMeta(pluginStore.previewDevice)
);
const previewViewport = computed(() =>
  isDevicePreview.value
    ? computePreviewViewportLayout(pluginStore.previewDevice, previewHostWidth.value)
    : null
);
const previewSummary = computed(() =>
  isDevicePreview.value
    ? summarizePreviewLayout(pluginStore.activeWidgets, pluginStore.previewDevice)
    : null
);
const previewOuterShellStyle = computed<Record<string, string> | undefined>(() => {
  if (!isDevicePreview.value || !previewViewport.value) return undefined;
  const style: Record<string, string> = {
    width: `${previewViewport.value.renderedWidth}px`,
  };
  if (previewViewport.value.isScaled && previewFrameHeight.value > 0) {
    style.height = `${Math.ceil(previewFrameHeight.value * previewViewport.value.scale)}px`;
  }
  return style;
});
const previewInnerFrameStyle = computed<Record<string, string> | undefined>(() => {
  if (!isDevicePreview.value || !previewViewport.value) return undefined;
  const style: Record<string, string> = {
    width: `${previewViewport.value.stageWidth}px`,
  };
  if (previewViewport.value.isScaled) {
    style.transform = `scale(${previewViewport.value.scale})`;
    style.transformOrigin = 'top left';
  }
  return style;
});
const previewFrameBezelClass = computed(() => {
  if (!isDevicePreview.value) return '';
  const surface = isLight.value
    ? 'bg-white/35 border-black/[0.14] text-zinc-900 shadow-[0_24px_64px_rgba(15,23,42,0.18)]'
    : 'bg-slate-950/38 border-white/[0.18] text-white shadow-[0_24px_64px_rgba(0,0,0,0.42)]';
  switch (pluginStore.previewDevice) {
    case 'mobile':
      return `rounded-[34px] border-2 backdrop-blur-xl ${surface}`;
    case 'tablet':
      return `rounded-[26px] border-2 backdrop-blur-xl ${surface}`;
    case 'desktop':
    case '2k':
    default:
      return `rounded-2xl border backdrop-blur-xl ${surface}`;
  }
});
const previewGridPaddingClass = computed(() => {
  if (!isDevicePreview.value) return '';
  switch (pluginStore.previewDevice) {
    case 'mobile':
      return 'px-3 pt-2.5 pb-3';
    case 'tablet':
      return 'px-5 py-4';
    case '2k':
      return 'px-8 py-6';
    case 'desktop':
    default:
      return 'px-6 py-5';
  }
});

function measurePreviewDimensions() {
  if (previewHostRef.value) {
    previewHostWidth.value = previewHostRef.value.clientWidth;
  } else if (typeof window !== 'undefined') {
    previewHostWidth.value = Math.max(320, window.innerWidth - 96);
  }
  if (previewFrameRef.value) {
    previewFrameHeight.value = previewFrameRef.value.offsetHeight;
  }
}

function attachPreviewObservers() {
  previewHostObserver?.disconnect();
  previewFrameObserver?.disconnect();
  previewHostObserver = null;
  previewFrameObserver = null;
  if (typeof ResizeObserver === 'undefined') return;
  if (previewHostRef.value) {
    previewHostObserver = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (typeof w === 'number' && w > 0) {
        previewHostWidth.value = w;
      }
    });
    previewHostObserver.observe(previewHostRef.value);
  }
  if (previewFrameRef.value) {
    previewFrameObserver = new ResizeObserver(() => {
      if (previewFrameRef.value) {
        previewFrameHeight.value = previewFrameRef.value.offsetHeight;
      }
    });
    previewFrameObserver.observe(previewFrameRef.value);
  }
}

watch(controlCenterOpen, (open) => {
  if (open) controlCenterMounted.value = true;
});

watch(
  () => props.windowOpen,
  (open) => {
    if (open) controlCenterOpen.value = false;
  }
);

// ===== 每日一言（主页左上角清爽呈现，点击可切换） =====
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

// ===== 左侧极细分类栏导航状态（'home' = 插件桌面 | number = 一级分类书签页） =====
const activeNav = ref<'home' | number>('home');
const activeSubId = ref<number | null>(null);
const scrollContainerRef = ref<HTMLElement | null>(null);
const railNavRef = ref<HTMLElement | null>(null);
const bookmarksViewRef = ref<InstanceType<typeof DesktopBookmarks> | null>(null);

const navSequence = computed<Array<'home' | number>>(() => [
  'home',
  ...props.topCategories.map((c) => c.id),
]);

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
  if (typeof activeNav.value !== 'number') return [];
  return subCategoriesByParent.value.get(activeNav.value) || [];
});

const bookmarkScopeKey = computed(() => {
  if (typeof activeNav.value !== 'number') return 'search';
  return activeSubId.value ? `cat-${activeNav.value}-sub-${activeSubId.value}` : `cat-${activeNav.value}`;
});

watch(
  () => props.topCategories,
  (cats) => {
    if (typeof activeNav.value === 'number' && !cats.some((c) => c.id === activeNav.value)) {
      activeNav.value = 'home';
    }
  }
);

watch(
  [activeNav, currentSubCategories],
  () => {
    const subs = currentSubCategories.value;
    if (subs.length > 0) {
      if (!activeSubId.value || !subs.some((s) => s.id === activeSubId.value)) {
        activeSubId.value = subs[0].id;
      }
    } else {
      activeSubId.value = null;
    }
  },
  { immediate: true }
);

// 预构建书签小写检索索引
const indexedBookmarks = computed(() =>
  props.bookmarks.map((bm) => ({
    bm,
    haystack: `${bm.title || ''}\n${bm.description || ''}\n${bm.url || ''}`.toLowerCase(),
  }))
);

const filteredSearchBookmarks = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return [];
  const out: Bookmark[] = [];
  for (const entry of indexedBookmarks.value) {
    if (entry.haystack.includes(q)) out.push(entry.bm);
  }
  return out;
});

const activeGroupBookmarks = computed(() => {
  if (typeof activeNav.value !== 'number') return [];
  if (activeSubId.value) {
    return props.bookmarks.filter((b) => b.category_id === activeSubId.value);
  }
  const subs = currentSubCategories.value;
  const ids = new Set<number>([activeNav.value, ...subs.map((s) => s.id)]);
  return props.bookmarks.filter((b) => b.category_id != null && ids.has(b.category_id));
});

function scrollActiveRailIntoView() {
  nextTick(() => {
    const activeBtn = railNavRef.value?.querySelector('[data-nav-active="true"]') as HTMLElement | null;
    activeBtn?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
}

function selectNav(target: 'home' | number, ev?: Event) {
  activeNav.value = target;
  if (target !== 'home' && pluginStore.previewDevice !== 'auto') {
    pluginStore.setPreviewDevice('auto');
  }
  searchQuery.value = '';
  if (wallpaperStore.cleanMode) {
    wallpaperStore.cleanMode = false;
  }
  if (scrollContainerRef.value) {
    scrollContainerRef.value.scrollTop = 0;
  }
  const btn = ev?.currentTarget as HTMLElement | undefined;
  if (btn) {
    btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else {
    scrollActiveRailIntoView();
  }
}

function stepNav(delta: 1 | -1) {
  const seq = navSequence.value;
  if (seq.length <= 1) return false;
  const idx = seq.indexOf(activeNav.value);
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= seq.length) return false;
  selectNav(seq[nextIdx]);
  return true;
}

watch(activeSubId, () => {
  if (scrollContainerRef.value && scrollContainerRef.value.scrollTop > 0) {
    scrollContainerRef.value.scrollTop = 0;
  }
});

// ===== Wheel & Touch Swipe Category Switching =====
let switchLockUntil = 0;
let wheelAccum = 0;
let wheelResetTimer: ReturnType<typeof setTimeout> | null = null;

function isInsideInnerScrollable(target: HTMLElement | null, deltaY: number, mainEl: HTMLElement | null): boolean {
  // 在侧边栏或主页任意插件卡片内滚动时，严禁触发整页翻页到书签页
  if (target?.closest('aside, .widget-card-item')) return true;
  let el = target;
  while (el && el !== mainEl && el !== document.body) {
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

function onCanvasWheel(e: WheelEvent) {
  if (props.windowOpen || wallpaperStore.cleanMode || searchQuery.value.trim()) return;
  if (isDevicePreview.value) return;
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.deltaY === 0) return;
  if (document.querySelector('[role="dialog"]')) return;

  const now = Date.now();
  if (now < switchLockUntil) {
    e.preventDefault();
    return;
  }

  const mainEl = scrollContainerRef.value;
  if (!mainEl) return;
  if (isInsideInnerScrollable(e.target as HTMLElement | null, e.deltaY, mainEl)) {
    wheelAccum = 0;
    return;
  }

  const wantsNext = e.deltaY > 0;
  const wantsPrev = e.deltaY < 0;
  const atBoundary = wantsNext
    ? mainEl.scrollTop + mainEl.clientHeight >= mainEl.scrollHeight - 6
    : mainEl.scrollTop <= 6;

  if (!atBoundary) {
    wheelAccum = 0;
    return;
  }

  const seq = navSequence.value;
  const curIdx = seq.indexOf(activeNav.value);
  if ((wantsNext && curIdx >= seq.length - 1) || (wantsPrev && curIdx <= 0)) {
    wheelAccum = 0;
    return;
  }

  e.preventDefault();
  wheelAccum += e.deltaY;
  if (wheelResetTimer) clearTimeout(wheelResetTimer);
  wheelResetTimer = setTimeout(() => {
    wheelAccum = 0;
  }, 200);

  if (wantsNext && wheelAccum >= 32) {
    wheelAccum = 0;
    switchLockUntil = now + 460;
    stepNav(1);
  } else if (wantsPrev && wheelAccum <= -32) {
    wheelAccum = 0;
    switchLockUntil = now + 460;
    stepNav(-1);
  }
}

let swipeStartY = 0;
let swipeStartX = 0;
let swipeBoundary: 'top' | 'bottom' | 'both' | null = null;
let horizontalSwipeActive = false;

function onSwipeTouchStart(e: TouchEvent) {
  horizontalSwipeActive = false;
  if (e.touches.length !== 1 || props.windowOpen || wallpaperStore.cleanMode || searchQuery.value.trim()) {
    swipeBoundary = null;
    return;
  }
  const target = e.target as HTMLElement | null;
  if (target?.closest('aside, nav, [role="dialog"], .widget-card-item, input, textarea')) {
    swipeBoundary = null;
    return;
  }
  swipeStartY = e.touches[0].clientY;
  swipeStartX = e.touches[0].clientX;
  horizontalSwipeActive = window.innerWidth < 640 && !pluginStore.editMode;
  const mainEl = scrollContainerRef.value;
  if (!mainEl) {
    swipeBoundary = null;
    return;
  }
  const atTop = mainEl.scrollTop <= 8;
  const atBottom = mainEl.scrollTop + mainEl.clientHeight >= mainEl.scrollHeight - 8;
  swipeBoundary = atTop && atBottom ? 'both' : atTop ? 'top' : atBottom ? 'bottom' : null;
}

function onSwipeTouchEnd(e: TouchEvent) {
  if (e.changedTouches.length !== 1) return;
  const dy = e.changedTouches[0].clientY - swipeStartY;
  const dx = e.changedTouches[0].clientX - swipeStartX;
  if (horizontalSwipeActive && Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.6) {
    horizontalSwipeActive = false;
    swipeBoundary = null;
    stepNav(dx < 0 ? 1 : -1);
    return;
  }
  horizontalSwipeActive = false;
  if (!swipeBoundary) return;
  if (Math.abs(dy) < 56 || Math.abs(dy) < Math.abs(dx) * 1.25) return;
  if (dy < -56 && (swipeBoundary === 'bottom' || swipeBoundary === 'both')) {
    stepNav(1);
  } else if (dy > 56 && (swipeBoundary === 'top' || swipeBoundary === 'both')) {
    stepNav(-1);
  }
}

// ===== Desktop Canvas Right-Click & Mobile Long-Press Menu =====
const {
  isOpen: desktopMenuOpen,
  x: desktopMenuX,
  y: desktopMenuY,
  openAt: openDesktopMenuAt,
  close: closeDesktopMenu,
} = useContextMenu({ width: 204, height: 320 });

function openDesktopMenu(e: MouseEvent) {
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
    return;
  }
  e.preventDefault();
  openDesktopMenuAt(e.clientX, e.clientY);
}

const bgLongPress = useLongPress({
  delay: 520,
  moveThreshold: 10,
  shouldIgnore: (e) => {
    const target = e.target as HTMLElement | null;
    return Boolean(target?.closest('.widget-card-item, .bm-draggable-item, button, input, textarea, a, aside, nav'));
  },
  onLongPress: (x, y) => openDesktopMenuAt(x, y),
});
const clearBgLp = bgLongPress.cancel;
const onDesktopTouchStart = (e: TouchEvent) => {
  bgLongPress.onTouchStart(e, undefined);
  onSwipeTouchStart(e);
};
const onDesktopTouchMove = bgLongPress.onTouchMove;
const onDesktopTouchEnd = (e: TouchEvent) => {
  clearBgLp();
  onSwipeTouchEnd(e);
};

function runDesktopAction(fn: () => void) {
  closeDesktopMenu();
  fn();
}

function createBookmarkFolder() {
  bookmarksViewRef.value?.createEmptyFolder();
}

function onDesktopKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented) return;
  const hasVisibleDialog = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).some((el) => {
    const cs = window.getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
  });
  if (props.windowOpen || hasVisibleDialog) return;
  if (e.key === 'Escape' && pluginStore.editMode) {
    pluginStore.setEditMode(false);
    return;
  }
  const active = document.activeElement as HTMLElement | null;
  const isEditing = Boolean(active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable));
  if (!isEditing && e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') {
    e.preventDefault();
    controlCenterOpen.value = !controlCenterOpen.value;
    return;
  }
  if (wallpaperStore.cleanMode || searchQuery.value.trim() || isEditing) return;
  if (e.key === 'PageDown') {
    e.preventDefault();
    stepNav(1);
  } else if (e.key === 'PageUp') {
    e.preventDefault();
    stepNav(-1);
  }
}

watch(
  [isDevicePreview, () => pluginStore.previewDevice, () => pluginStore.activeWidgets.length, activeNav],
  () => {
    nextTick(() => {
      measurePreviewDimensions();
      attachPreviewObservers();
    });
  }
);

onMounted(() => {
  wallpaperStore.initRotation();
  window.addEventListener('keydown', onDesktopKeydown);
  nextTick(() => {
    measurePreviewDimensions();
    attachPreviewObservers();
  });
});

onUnmounted(() => {
  closeDesktopMenu();
  clearBgLp();
  previewHostObserver?.disconnect();
  previewFrameObserver?.disconnect();
  previewHostObserver = null;
  previewFrameObserver = null;
  if (wheelResetTimer) {
    clearTimeout(wheelResetTimer);
    wheelResetTimer = null;
  }
  window.removeEventListener('keydown', onDesktopKeydown);
});
</script>

<template>
  <div
    class="fixed inset-0 h-screen h-dvh w-full overflow-hidden flex"
    @contextmenu="openDesktopMenu"
    @wheel="onCanvasWheel"
    @touchstart.passive="onDesktopTouchStart"
    @touchmove.passive="onDesktopTouchMove"
    @touchend="onDesktopTouchEnd"
    @touchcancel="clearBgLp"
  >
    <!-- Full-Bleed Immersive Wallpaper -->
    <WallpaperLayer />

    <!-- ==================== SLIM GLASS LEFT RAIL (Desktop & Tablet) ==================== -->
    <aside
      v-if="!wallpaperStore.cleanMode"
      class="hidden sm:flex relative z-20 w-[62px] 2xl:w-[68px] shrink-0 h-full flex-col items-center py-3.5 select-none backdrop-blur-2xl border-r transition-colors duration-300"
      :class="
        isLight
          ? 'bg-white/55 border-black/[0.08] text-zinc-800 shadow-[1px_0_16px_rgba(15,23,42,0.06)]'
          : 'bg-slate-950/42 border-white/[0.12] text-white shadow-[1px_0_20px_rgba(0,0,0,0.28)]'
      "
      aria-label="一级分类侧边栏"
    >
      <!-- Top Project Icon -->
      <button
        type="button"
        class="size-8 sm:size-9 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-150 hover:scale-105 active:scale-95 cursor-pointer border-0 bg-transparent p-0 overflow-hidden shadow-xs"
        :title="siteStore.siteName"
        @click="selectNav('home')"
      >
        <img
          :src="projectLogoSrc"
          :alt="siteStore.siteName"
          class="size-8 sm:size-9 object-cover rounded-xl"
        />
      </button>

      <!-- Scrollable Nav: 首页 + 一级分类 -->
      <nav
        ref="railNavRef"
        class="flex-1 min-h-0 w-full flex flex-col items-center gap-1 px-1 sm:px-1.5 mt-3 overflow-y-auto scrollbar-none"
        aria-label="桌面与书签分类"
      >
        <div class="my-auto w-full flex flex-col items-center gap-1 py-1">
          <!-- 首页（插件桌面） -->
          <button
            type="button"
            :data-nav-active="activeNav === 'home' ? 'true' : undefined"
            :aria-current="activeNav === 'home' ? 'page' : undefined"
            class="w-full py-1.5 sm:py-2 px-0.5 sm:px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-all duration-150 cursor-pointer border-0 shrink-0"
            :class="
              activeNav === 'home'
                ? isLight
                  ? 'bg-zinc-900/12 text-zinc-950 font-semibold shadow-2xs'
                  : 'bg-white/22 text-white font-semibold shadow-2xs'
                : isLight
                  ? 'bg-transparent text-zinc-600 hover:text-zinc-950 hover:bg-zinc-900/[0.06]'
                  : 'bg-transparent text-white/70 hover:text-white hover:bg-white/[0.1]'
            "
            title="首页 · 插件桌面"
            @click="selectNav('home', $event)"
          >
            <Home class="size-4 sm:size-[17px] shrink-0" />
            <span class="text-[9.5px] sm:text-[10px] leading-none truncate max-w-full">首页</span>
          </button>

          <div
            v-if="topCategories.length > 0"
            class="w-5 sm:w-6 h-px my-0.5 shrink-0"
            :class="isLight ? 'bg-black/[0.08]' : 'bg-white/[0.14]'"
          />

          <!-- 一级分类列表 -->
          <button
            v-for="cat in topCategories"
            :key="cat.id"
            type="button"
            :data-nav-active="activeNav === cat.id ? 'true' : undefined"
            :aria-current="activeNav === cat.id ? 'page' : undefined"
            class="w-full py-1.5 sm:py-2 px-0.5 sm:px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-all duration-150 cursor-pointer border-0 shrink-0"
            :class="
              activeNav === cat.id
                ? isLight
                  ? 'bg-zinc-900/12 text-zinc-950 font-semibold shadow-2xs'
                  : 'bg-white/22 text-white font-semibold shadow-2xs'
                : isLight
                  ? 'bg-transparent text-zinc-600 hover:text-zinc-950 hover:bg-zinc-900/[0.06]'
                  : 'bg-transparent text-white/70 hover:text-white hover:bg-white/[0.1]'
            "
            :title="cat.name"
            @click="selectNav(cat.id, $event)"
          >
            <CategorySolidIcon :icon="cat.icon" class="size-4 sm:size-[17px] shrink-0" />
            <span class="text-[9.5px] sm:text-[10px] leading-none truncate max-w-[42px] sm:max-w-[48px]">{{ cat.name }}</span>
          </button>
        </div>
      </nav>
    </aside>

    <!-- ==================== MAIN FULL-WIDTH OS CANVAS ==================== -->
    <div
      class="relative z-10 flex-1 min-w-0 h-full flex flex-col transition-[transform,opacity] duration-300 ease-out origin-center"
      :class="windowOpen ? 'scale-[0.986] opacity-90 pointer-events-none select-none' : 'opacity-100'"
    >
      <!-- Scrollable Full-Width Workspace Content -->
      <main
        ref="scrollContainerRef"
        class="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col"
      >
        <!-- Top Minimal Floating Bar (Home only; in-flow so it scrolls away naturally on mobile) -->
        <header
          v-if="!wallpaperStore.cleanMode && activeNav === 'home'"
          class="relative z-20 w-full max-w-[96rem] 2k:max-w-[110rem] mx-auto flex items-center justify-between gap-2.5 sm:gap-3 px-3 sm:px-6 lg:px-8 xl:px-10 pt-3 sm:pt-3.5 pb-1 shrink-0 select-none"
          :class="pluginStore.editMode ? 'flex-wrap' : ''"
        >
          <!-- Left: Edit Mode Device Preview Switcher OR Daily Quote -->
          <div
            v-if="pluginStore.editMode"
            role="tablist"
            aria-label="多设备视口预览"
            class="inline-flex items-center gap-0.5 p-1 rounded-full border backdrop-blur-xl shadow-md max-w-full overflow-x-auto scrollbar-none"
            :class="
              isLightCanvas
                ? 'bg-white/80 border-black/[0.08] text-zinc-700'
                : 'bg-zinc-950/68 border-white/[0.14] text-white/80'
            "
          >
            <button
              v-for="preset in EDIT_PREVIEW_DEVICES"
              :key="preset.id"
              type="button"
              role="tab"
              :aria-selected="pluginStore.previewDevice === preset.id"
              :title="preset.statusHint"
              class="h-6 sm:h-7 px-2 sm:px-2.5 rounded-full text-[11px] sm:text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-all cursor-pointer border-0"
              :class="
                pluginStore.previewDevice === preset.id
                  ? 'bg-primary text-primary-foreground shadow-sm font-semibold'
                  : isLightCanvas
                    ? 'bg-transparent text-zinc-700 hover:bg-black/[0.06] hover:text-zinc-950'
                    : 'bg-transparent text-white/80 hover:bg-white/[0.12] hover:text-white'
              "
              @click="pluginStore.setPreviewDevice(preset.id)"
            >
              <component :is="PREVIEW_DEVICE_ICONS[preset.id]" class="size-3.5 shrink-0" />
              <span>{{ preset.label }}</span>
            </button>
          </div>

          <button
            v-else
            type="button"
            class="hidden sm:inline-flex items-center gap-1.5 bg-transparent border-0 px-1 py-1 rounded-full text-xs font-normal tracking-wide transition-opacity hover:opacity-100 cursor-pointer select-none min-w-0 max-w-[34%] lg:max-w-[38%]"
            :class="
              isLightCanvas
                ? 'text-zinc-800/85 hover:text-zinc-950'
                : 'text-white/85 hover:text-white [text-shadow:0_1px_6px_rgba(0,0,0,0.5)]'
            "
            title="每日一言 · 点击切换下一句"
            @click="nextQuote"
          >
            <Sparkles class="size-3.5 shrink-0 opacity-80" />
            <span class="truncate">{{ currentQuote }}</span>
          </button>

          <!-- Right: Edit Done OR Settings Icon -->
          <div class="flex items-center gap-2 shrink-0 ml-auto">
            <button
              v-if="pluginStore.editMode"
              type="button"
              class="h-7 px-3 rounded-full bg-white/85 dark:bg-zinc-800/90 text-foreground text-xs font-medium shadow-md inline-flex items-center gap-1 shrink-0 cursor-pointer hover:opacity-90 transition-opacity"
              title="按组件尺寸紧凑排列桌面"
              @click="pluginStore.autoArrangeWidgets()"
            >
              <Sparkles class="size-3.5 text-primary" />
              <span>一键整理</span>
            </button>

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
              type="button"
              class="size-8 rounded-lg flex items-center justify-center bg-transparent border-0 transition-all hover:scale-105 active:scale-95 cursor-pointer"
              :class="
                isLightCanvas
                  ? 'text-zinc-800/85 hover:text-zinc-950 hover:bg-black/[0.06]'
                  : 'text-white/85 hover:text-white hover:bg-white/[0.12] [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.45))]'
              "
              title="控制中心 (Alt + C)"
              aria-label="控制中心"
              @click="controlCenterOpen = !controlCenterOpen"
            >
              <SlidersHorizontal class="size-[17px]" />
            </button>

            <button
              type="button"
              class="size-8 rounded-lg flex items-center justify-center bg-transparent border-0 transition-all hover:scale-105 active:scale-95 cursor-pointer"
              :class="
                isLightCanvas
                  ? 'text-zinc-800/85 hover:text-zinc-950 hover:bg-black/[0.06]'
                  : 'text-white/85 hover:text-white hover:bg-white/[0.12] [filter:drop-shadow(0_1px_4px_rgba(0,0,0,0.45))]'
              "
              :title="isLoggedIn ? '系统设置' : '管理员登录'"
              :aria-label="isLoggedIn ? '系统设置' : '管理员登录'"
              @click="isLoggedIn ? emit('openAdmin') : emit('openLogin', 'admin')"
            >
              <Settings v-if="isLoggedIn" class="size-[18px]" />
              <CircleUserRound v-else class="size-[18px]" />
            </button>
          </div>
        </header>

        <div
          class="w-full max-w-[96rem] 2k:max-w-[110rem] mx-auto px-3 sm:px-6 lg:px-8 xl:px-10 flex-1 flex flex-col"
          :class="
            wallpaperStore.cleanMode
              ? 'justify-center py-12'
              : activeNav === 'home'
                ? isDevicePreview
                  ? 'pt-2 sm:pt-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-16 justify-start'
                  : 'pt-2 sm:pt-5 pb-[calc(5.25rem+env(safe-area-inset-bottom))] sm:pb-12 sm:justify-center'
                : 'pt-4 sm:pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-12'
          "
        >
          <!-- Clean Wallpaper Mode: Only Clock -->
          <div v-if="wallpaperStore.cleanMode" class="w-full flex flex-col items-center">
            <DesktopClockWidget v-if="wallpaperStore.config.clockEnabled" size="full" />
          </div>

          <!-- ==================== VIEW A: 全宽首页插件桌面 ==================== -->
          <div v-else-if="activeNav === 'home'" class="w-full flex flex-col">
            <div ref="previewHostRef" class="w-full flex flex-col items-center">
              <div
                :class="isDevicePreview ? 'relative mx-auto overflow-hidden transition-[width] duration-200' : 'w-full'"
                :style="previewOuterShellStyle"
              >
                <div
                  ref="previewFrameRef"
                  :class="isDevicePreview ? ['flex flex-col transition-colors duration-200', previewFrameBezelClass] : 'w-full'"
                  :style="previewInnerFrameStyle"
                >
                  <!-- Simulated Device Top Bezel / Status Bar -->
                  <div
                    v-if="isDevicePreview"
                    class="flex flex-col select-none border-b"
                    :class="isLight ? 'border-black/[0.08]' : 'border-white/[0.12]'"
                  >
                    <div
                      v-if="pluginStore.previewDevice === 'mobile'"
                      class="pt-2.5 pb-1 flex justify-center"
                    >
                      <span
                        class="w-20 h-4 rounded-full"
                        :class="isLight ? 'bg-zinc-900/80' : 'bg-black/75 border border-white/15'"
                      />
                    </div>
                    <div class="flex items-center justify-between gap-2 px-3.5 py-2 text-[11px]">
                      <div class="flex items-center gap-2 min-w-0">
                        <div
                          v-if="pluginStore.previewDevice !== 'mobile'"
                          class="flex items-center gap-1.5 shrink-0"
                          aria-hidden="true"
                        >
                          <span class="size-2.5 rounded-full bg-rose-400/80" />
                          <span class="size-2.5 rounded-full bg-amber-400/80" />
                          <span class="size-2.5 rounded-full bg-emerald-400/80" />
                        </div>
                        <span
                          class="font-medium truncate"
                          :class="isLight ? 'text-zinc-800' : 'text-white/90'"
                        >
                          {{ activePreviewMeta.statusHint }}
                        </span>
                      </div>

                      <div class="flex items-center gap-1.5 shrink-0">
                        <span
                          v-if="previewSummary && previewSummary.clampedCount > 0"
                          class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-600 dark:text-amber-300 text-[10px] font-medium"
                          :title="previewSummary.warningMessage || undefined"
                        >
                          <AlertTriangle class="size-2.5 shrink-0" />
                          <span>{{ previewSummary.clampedCount }} 项适配</span>
                        </span>
                        <span
                          v-if="previewViewport?.isScaled"
                          class="px-1.5 py-0.5 rounded-full text-[10px] font-mono"
                          :class="isLight ? 'bg-black/[0.07] text-zinc-700' : 'bg-white/[0.12] text-white/85'"
                        >
                          缩放 {{ previewViewport.scalePercent }}%
                        </span>
                        <button
                          type="button"
                          class="size-5 rounded-full inline-flex items-center justify-center border-0 cursor-pointer transition-colors"
                          :class="
                            isLight
                              ? 'bg-black/[0.06] hover:bg-black/[0.12] text-zinc-700'
                              : 'bg-white/[0.1] hover:bg-white/[0.2] text-white/85'
                          "
                          title="恢复自适应视图"
                          aria-label="恢复自适应视图"
                          @click="pluginStore.setPreviewDevice('auto')"
                        >
                          <RotateCcw class="size-3" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <!-- Desktop Widget Grid (Single Mounted Instance across All Preview Modes) -->
                  <div :class="previewGridPaddingClass">
                    <WidgetGrid
                      v-if="wallpaperStore.config.showWidgets"
                      v-model:search-query="searchQuery"
                      :is-logged-in="isLoggedIn"
                      @open-app="(v, payload) => emit('openApp', v, payload)"
                      @open-login="(v) => emit('openLogin', v)"
                      @open-plugin-store="emit('openPluginStore')"
                      @open-command-palette="emit('openCommandPalette')"
                    />
                  </div>

                  <!-- Simulated Mobile Floating Glass Bottom Dock Preview -->
                  <div
                    v-if="isDevicePreview && pluginStore.previewDevice === 'mobile'"
                    aria-hidden="true"
                    class="px-3 pt-1 pb-2.5 select-none pointer-events-none"
                  >
                    <div
                      class="h-12 rounded-2xl border backdrop-blur-2xl px-2 flex items-center gap-1 shadow-lg"
                      :class="
                        isLight
                          ? 'bg-white/75 border-black/[0.08] text-zinc-800'
                          : 'bg-slate-950/65 border-white/[0.14] text-white'
                      "
                    >
                      <div class="flex-1 min-w-0 flex items-center gap-1 overflow-hidden">
                        <span
                          class="h-8 px-2 rounded-xl inline-flex items-center gap-1 text-[11px] font-semibold shrink-0"
                          :class="isLight ? 'bg-zinc-900/12 text-zinc-950' : 'bg-white/22 text-white'"
                        >
                          <Home class="size-3.5 shrink-0" />
                          <span>首页</span>
                        </span>
                        <span
                          v-for="cat in topCategories.slice(0, 2)"
                          :key="cat.id"
                          class="h-8 px-2 rounded-xl inline-flex items-center gap-1 text-[11px] shrink-0 opacity-75"
                        >
                          <CategorySolidIcon :icon="cat.icon" class="size-3 shrink-0" />
                          <span class="max-w-[3.25rem] truncate">{{ cat.name }}</span>
                        </span>
                      </div>
                      <span
                        class="w-px h-5 mx-0.5 shrink-0"
                        :class="isLight ? 'bg-black/[0.1]' : 'bg-white/[0.16]'"
                      />
                      <span class="size-7 rounded-lg flex items-center justify-center opacity-80">
                        <Search class="size-3.5" />
                      </span>
                      <span class="size-7 rounded-lg flex items-center justify-center opacity-80">
                        <SlidersHorizontal class="size-3.5" />
                      </span>
                      <span class="size-7 rounded-lg flex items-center justify-center opacity-80">
                        <Settings v-if="isLoggedIn" class="size-3.5" />
                        <CircleUserRound v-else class="size-3.5" />
                      </span>
                    </div>
                    <div class="mt-2 flex justify-center">
                      <span
                        class="w-24 h-1 rounded-full"
                        :class="isLight ? 'bg-zinc-900/35' : 'bg-white/40'"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- iOS Edit Mode Floating Bottom Guide Pill -->
            <div
              v-if="pluginStore.editMode"
              class="fixed bottom-20 sm:bottom-5 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100vw-24px)] px-3.5 sm:px-4 py-1.5 rounded-full bg-zinc-950/82 text-white/90 border border-white/15 backdrop-blur-xl shadow-2xl text-[11px] font-medium flex items-center gap-2 select-none pointer-events-none"
            >
              <span class="truncate">拖拽排序或重叠合并文件夹 · 拖拽右下角改尺寸 · ESC 完成</span>
            </div>

            <!-- Instant Bookmark Search Results Panel when Typing in Search Plugin -->
            <div v-if="searchQuery.trim()" class="mt-6 space-y-4">
              <div class="flex items-center justify-center gap-2">
                <span
                  class="text-xs font-semibold"
                  :class="isLight ? 'text-zinc-800' : 'text-white/90 [text-shadow:0_1px_4px_rgba(0,0,0,0.45)]'"
                >
                  站内书签匹配
                </span>
                <span
                  class="text-[11px] font-mono"
                  :class="isLight ? 'text-zinc-600' : 'text-white/65'"
                >
                  ({{ filteredSearchBookmarks.length }})
                </span>
              </div>

              <DesktopBookmarks
                v-if="filteredSearchBookmarks.length > 0"
                :bookmarks="filteredSearchBookmarks"
                :is-logged-in="isLoggedIn"
                scope-key="search"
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
          </div>

          <!-- ==================== VIEW B: 全宽纯净 iOS 图标书签页 ==================== -->
          <div v-else class="w-full flex flex-col space-y-5 sm:space-y-6">
            <!-- Subcategory Frosted Pills + Right-Aligned Add Bookmark Icon on Same Row -->
            <div class="flex items-center justify-between gap-2">
              <div
                v-if="currentSubCategories.length > 0"
                class="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto touch-pan-x scrollbar-none py-0.5"
              >
                <button
                  v-for="sub in currentSubCategories"
                  :key="sub.id"
                  type="button"
                  class="h-7 px-3.5 rounded-full text-xs font-medium transition-all duration-150 cursor-pointer shrink-0 border backdrop-blur-md"
                  :class="
                    activeSubId === sub.id
                      ? isLight
                        ? 'bg-zinc-900 text-white border-zinc-900 font-semibold shadow-sm'
                        : 'bg-white text-zinc-900 border-white font-semibold shadow-sm'
                      : isLight
                        ? 'bg-white/60 hover:bg-white/85 text-zinc-700 border-black/[0.08]'
                        : 'bg-white/[0.12] hover:bg-white/[0.22] text-white/85 border-white/[0.16]'
                  "
                  @click="activeSubId = sub.id"
                >
                  {{ sub.name }}
                </button>
              </div>
              <div v-else class="flex-1" />

              <button
                type="button"
                class="size-7 rounded-full backdrop-blur-md border flex items-center justify-center shrink-0 transition-all hover:scale-105 active:scale-95 cursor-pointer"
                :class="
                  isLight
                    ? 'bg-white/65 hover:bg-white/90 text-zinc-800 border-black/[0.08]'
                    : 'bg-white/[0.14] hover:bg-white/[0.25] text-white border-white/[0.18]'
                "
                title="添加书签"
                aria-label="添加书签"
                @click="isLoggedIn ? emit('addBookmark') : emit('openLogin', 'admin')"
              >
                <Plus class="size-3.5" />
              </button>
            </div>

            <!-- Bookmarks iOS Icon Grid (with Folder Support) -->
            <div v-if="loading" class="py-16 flex flex-col items-center justify-center gap-2">
              <Loader2 class="size-6 animate-spin" :class="isLight ? 'text-zinc-600' : 'text-white/75'" />
              <span class="text-xs" :class="isLight ? 'text-zinc-600' : 'text-white/75'">正在加载书签...</span>
            </div>

            <DesktopBookmarks
              v-else
              ref="bookmarksViewRef"
              :bookmarks="activeGroupBookmarks"
              :is-logged-in="isLoggedIn"
              :scope-key="bookmarkScopeKey"
              :show-add-tile="isLoggedIn"
              @copy="(bm) => emit('copyBookmark', bm)"
              @edit="(bm) => emit('editBookmark', bm)"
              @delete="(bm) => emit('deleteBookmark', bm)"
              @reorder="(items) => emit('reorderBookmarks', items)"
              @add-bookmark="emit('addBookmark')"
            />
          </div>
        </div>
      </main>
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
          <template v-if="activeNav === 'home'">
            <button
              type="button"
              class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
              @click="runDesktopAction(() => pluginStore.toggleEditMode())"
            >
              <SlidersHorizontal class="size-3.5 text-muted-foreground" />
              <span>{{ pluginStore.editMode ? '退出编辑模式' : '编辑模式' }}</span>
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
              <span>主题样式</span>
            </button>
          </template>

          <template v-else>
            <button
              type="button"
              class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
              @click="runDesktopAction(createBookmarkFolder)"
            >
              <FolderPlus class="size-3.5 text-muted-foreground" />
              <span>新建书签文件夹</span>
            </button>
          </template>

          <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />

          <button
            type="button"
            class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
            @click="runDesktopAction(() => (isLoggedIn ? emit('addBookmark') : emit('openLogin', 'admin')))"
          >
            <BookmarkPlus class="size-3.5 text-muted-foreground" />
            <span>添加书签</span>
          </button>
        </div>
      </Transition>
    </Teleport>

    <!-- Mobile Floating Glass Bottom Dock -->
    <nav
      v-if="!wallpaperStore.cleanMode"
      aria-label="移动端底部导航栏"
      class="sm:hidden fixed bottom-2.5 inset-x-3 z-30 pb-[env(safe-area-inset-bottom)] pointer-events-none select-none"
    >
      <div
        class="pointer-events-auto h-14 rounded-2xl border backdrop-blur-2xl px-2 flex items-center gap-1 shadow-2xl"
        :class="
          isLight
            ? 'bg-white/75 border-black/[0.08] text-zinc-800 shadow-[0_10px_30px_rgba(15,23,42,0.12)]'
            : 'bg-slate-950/65 border-white/[0.14] text-white shadow-[0_12px_32px_rgba(0,0,0,0.42)]'
        "
      >
        <div class="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto scrollbar-none py-1">
          <button
            type="button"
            class="h-9 px-2.5 rounded-xl inline-flex items-center gap-1 text-[11px] font-medium shrink-0 transition-all cursor-pointer border-0"
            :class="
              activeNav === 'home'
                ? isLight
                  ? 'bg-zinc-900/12 text-zinc-950 font-semibold'
                  : 'bg-white/22 text-white font-semibold'
                : isLight
                  ? 'bg-transparent text-zinc-600'
                  : 'bg-transparent text-white/75'
            "
            @click="selectNav('home', $event)"
          >
            <Home class="size-4 shrink-0" />
            <span>首页</span>
          </button>
          <button
            v-for="cat in topCategories"
            :key="cat.id"
            type="button"
            class="h-9 px-2.5 rounded-xl inline-flex items-center gap-1 text-[11px] font-medium shrink-0 transition-all cursor-pointer border-0"
            :class="
              activeNav === cat.id
                ? isLight
                  ? 'bg-zinc-900/12 text-zinc-950 font-semibold'
                  : 'bg-white/22 text-white font-semibold'
                : isLight
                  ? 'bg-transparent text-zinc-600'
                  : 'bg-transparent text-white/75'
            "
            @click="selectNav(cat.id, $event)"
          >
            <CategorySolidIcon :icon="cat.icon" class="size-3.5 shrink-0" />
            <span class="max-w-[4.5rem] truncate">{{ cat.name }}</span>
          </button>
        </div>

        <div
          class="w-px h-6 mx-0.5 shrink-0"
          :class="isLight ? 'bg-black/[0.1]' : 'bg-white/[0.16]'"
        />

        <button
          type="button"
          class="size-9 rounded-xl flex items-center justify-center shrink-0 bg-transparent border-0 cursor-pointer active:scale-95 transition-transform"
          :class="isLight ? 'text-zinc-700' : 'text-white/85'"
          aria-label="全局搜索"
          @click="emit('openCommandPalette')"
        >
          <Search class="size-4" />
        </button>
        <button
          type="button"
          class="size-9 rounded-xl flex items-center justify-center shrink-0 bg-transparent border-0 cursor-pointer active:scale-95 transition-transform"
          :class="isLight ? 'text-zinc-700' : 'text-white/85'"
          aria-label="控制中心"
          @click="controlCenterOpen = !controlCenterOpen"
        >
          <SlidersHorizontal class="size-4" />
        </button>
        <button
          type="button"
          class="size-9 rounded-xl flex items-center justify-center shrink-0 bg-transparent border-0 cursor-pointer active:scale-95 transition-transform"
          :class="isLight ? 'text-zinc-700' : 'text-white/85'"
          :aria-label="isLoggedIn ? '系统设置' : '管理员登录'"
          @click="isLoggedIn ? emit('openAdmin') : emit('openLogin', 'admin')"
        >
          <Settings v-if="isLoggedIn" class="size-4" />
          <CircleUserRound v-else class="size-4" />
        </button>
      </div>
    </nav>

    <!-- iOS Control Center (按需懒加载，减轻首屏包体) -->
    <IosControlCenter
      v-if="controlCenterMounted"
      :open="controlCenterOpen"
      :recent-views="recentViews || []"
      @close="controlCenterOpen = false"
      @open-app="(v) => emit('openApp', v)"
      @open-wallpaper-studio="emit('openWallpaperStudio')"
      @open-plugin-store="emit('openPluginStore')"
      @open-shortcuts="emit('openShortcuts')"
    />
  </div>
</template>
