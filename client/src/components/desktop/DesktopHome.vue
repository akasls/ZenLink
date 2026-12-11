<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import {
  Home,
  Image as ImageIcon,
  Blocks,
  Loader2,
  FolderOpen,
  Settings,
  LogIn,
  BookmarkPlus,
  Shuffle,
  Plus,
  SlidersHorizontal,
  Check,
  Sparkles,
  Palette,
} from 'lucide-vue-next';
import WallpaperLayer from './WallpaperLayer.vue';
import DesktopClockWidget from '@/plugins/builtin/desktop-clock/Widget.vue';
import DesktopSearch from './DesktopSearch.vue';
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

const isLight = computed(() => wallpaperStore.isLightWallpaper);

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

// ===== 左侧极细分类栏导航状态（'home' = 插件桌面 | number = 一级分类书签页） =====
const activeNav = ref<'home' | number>('home');
const activeSubId = ref<number | null>(null);
const scrollContainerRef = ref<HTMLElement | null>(null);

// ===== 书签图标风格偏好：'auto'（白底 iOS 图标 + 低清/失效自动渐变字母）| 'monogram'（纯色 Apple 渐变字母） =====
const BM_ICON_MODE_KEY = 'zl_bm_icon_mode';
const bookmarkIconMode = ref<'auto' | 'monogram'>(
  (() => {
    try {
      return localStorage.getItem(BM_ICON_MODE_KEY) === 'monogram' ? 'monogram' : 'auto';
    } catch {
      return 'auto';
    }
  })()
);

function toggleBookmarkIconMode() {
  bookmarkIconMode.value = bookmarkIconMode.value === 'auto' ? 'monogram' : 'auto';
  try {
    localStorage.setItem(BM_ICON_MODE_KEY, bookmarkIconMode.value);
  } catch {}
}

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

const topCategoryMap = computed(() => {
  const map = new Map<number, CategoryItem>();
  for (const c of props.topCategories) {
    map.set(c.id, c);
  }
  return map;
});

const activeTopCategory = computed(() =>
  typeof activeNav.value === 'number' ? topCategoryMap.value.get(activeNav.value) || null : null
);

const currentSubCategories = computed(() => {
  if (typeof activeNav.value !== 'number') return [];
  return subCategoriesByParent.value.get(activeNav.value) || [];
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

function selectNav(target: 'home' | number, ev?: Event) {
  activeNav.value = target;
  searchQuery.value = '';
  if (wallpaperStore.cleanMode) {
    wallpaperStore.cleanMode = false;
  }
  if (scrollContainerRef.value) {
    scrollContainerRef.value.scrollTop = 0;
  }
  const btn = ev?.currentTarget as HTMLElement | undefined;
  btn?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
}

watch(activeSubId, () => {
  if (scrollContainerRef.value && scrollContainerRef.value.scrollTop > 0) {
    scrollContainerRef.value.scrollTop = 0;
  }
});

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
const onDesktopTouchStart = (e: TouchEvent) => bgLongPress.onTouchStart(e, undefined);
const onDesktopTouchMove = bgLongPress.onTouchMove;

function runDesktopAction(fn: () => void) {
  closeDesktopMenu();
  fn();
}

function onDesktopKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && pluginStore.editMode) {
    pluginStore.setEditMode(false);
  }
}

function handleQuickAdd() {
  if (activeNav.value === 'home') {
    emit('openPluginStore');
  } else if (props.isLoggedIn) {
    emit('addBookmark');
  } else {
    emit('openLogin', 'admin');
  }
}

onMounted(() => {
  wallpaperStore.initRotation();
  window.addEventListener('keydown', onDesktopKeydown);
});

onUnmounted(() => {
  closeDesktopMenu();
  clearBgLp();
  window.removeEventListener('keydown', onDesktopKeydown);
});
</script>

<template>
  <div
    class="fixed inset-0 h-screen h-dvh w-full overflow-hidden flex"
    @contextmenu="openDesktopMenu"
    @touchstart.passive="onDesktopTouchStart"
    @touchmove.passive="onDesktopTouchMove"
    @touchend="clearBgLp"
    @touchcancel="clearBgLp"
  >
    <!-- Full-Bleed Immersive Wallpaper (Shared seamlessly by Home & All Category Views) -->
    <WallpaperLayer />

    <!-- ==================== DESKTOP SLIM GLASS LEFT RAIL (sm+) ==================== -->
    <aside
      v-if="!wallpaperStore.cleanMode"
      class="hidden sm:flex relative z-20 w-[62px] shrink-0 h-full flex-col items-center py-3.5 justify-between select-none backdrop-blur-2xl border-r transition-colors duration-300"
      :class="
        isLight
          ? 'bg-white/55 border-black/[0.08] text-zinc-800 shadow-[1px_0_16px_rgba(15,23,42,0.06)]'
          : 'bg-slate-950/42 border-white/[0.12] text-white shadow-[1px_0_20px_rgba(0,0,0,0.28)]'
      "
      aria-label="一级分类侧边栏"
    >
      <!-- Top Brand Logo -->
      <button
        type="button"
        class="size-9 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-150 hover:scale-105 active:scale-95 cursor-pointer border-0"
        :class="
          siteStore.siteLogo
            ? 'bg-white/20 p-1 shadow-xs'
            : 'bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-md font-bold text-sm'
        "
        :title="siteStore.siteName"
        @click="selectNav('home')"
      >
        <img
          v-if="siteStore.siteLogo"
          :src="siteStore.siteLogo"
          :alt="siteStore.siteName"
          class="size-7 object-contain rounded-lg"
        />
        <span v-else>{{ (siteStore.siteName || 'Z').slice(0, 1) }}</span>
      </button>

      <!-- Middle Scrollable Nav: 首页 + 一级分类 -->
      <nav
        class="flex-1 min-h-0 w-full flex flex-col items-center gap-1 px-1.5 my-3 overflow-y-auto scrollbar-none"
        aria-label="桌面与书签分类"
      >
        <div class="my-auto w-full flex flex-col items-center gap-1 py-1">
          <!-- 首页（插件桌面） -->
          <button
            type="button"
            class="w-full py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-all duration-150 cursor-pointer border-0 shrink-0"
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
            <Home class="size-[17px] shrink-0" />
            <span class="text-[10px] leading-none truncate max-w-full">首页</span>
          </button>

          <div
            v-if="topCategories.length > 0"
            class="w-6 h-px my-0.5 shrink-0"
            :class="isLight ? 'bg-black/[0.08]' : 'bg-white/[0.14]'"
          />

          <!-- 一级分类列表 -->
          <button
            v-for="cat in topCategories"
            :key="cat.id"
            type="button"
            class="w-full py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-all duration-150 cursor-pointer border-0 shrink-0"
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
            <CategorySolidIcon :icon="cat.icon" class="size-[17px] shrink-0" />
            <span class="text-[10px] leading-none truncate max-w-[48px]">{{ cat.name }}</span>
          </button>
        </div>
      </nav>

      <!-- Bottom Quick Actions: + / Settings -->
      <div class="flex flex-col items-center gap-1.5 shrink-0">
        <button
          type="button"
          class="size-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer border-0"
          :class="
            isLight
              ? 'text-zinc-600 hover:text-zinc-950 hover:bg-zinc-900/[0.08]'
              : 'text-white/75 hover:text-white hover:bg-white/[0.14]'
          "
          :title="activeNav === 'home' ? '插件中心' : '新增书签'"
          @click="handleQuickAdd"
        >
          <Plus class="size-[17px]" />
        </button>

        <button
          type="button"
          class="size-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer border-0"
          :class="
            isLight
              ? 'text-zinc-600 hover:text-zinc-950 hover:bg-zinc-900/[0.08]'
              : 'text-white/75 hover:text-white hover:bg-white/[0.14]'
          "
          :title="isLoggedIn ? '系统设置' : '管理员登录'"
          @click="isLoggedIn ? emit('openAdmin') : emit('openLogin', 'admin')"
        >
          <Settings v-if="isLoggedIn" class="size-[17px]" />
          <LogIn v-else class="size-[17px]" />
        </button>
      </div>
    </aside>

    <!-- ==================== MAIN OS CANVAS ==================== -->
    <div
      class="relative z-10 flex-1 min-w-0 h-full flex flex-col transition-[transform,opacity] duration-300 ease-out origin-center"
      :class="windowOpen ? 'scale-[0.986] opacity-90 pointer-events-none select-none' : 'opacity-100'"
    >
      <!-- Top Minimal Floating Bar -->
      <header
        v-if="!wallpaperStore.cleanMode"
        class="relative z-20 flex items-center justify-between gap-2 px-4 sm:px-7 pt-3 sm:pt-3.5 pb-1 shrink-0 select-none"
      >
        <!-- Mobile Brand Title -->
        <button
          type="button"
          class="flex sm:hidden items-center gap-1.5 bg-transparent border-0 p-0.5 text-sm font-semibold tracking-tight cursor-pointer shrink-0"
          :class="isLight ? 'text-zinc-900' : 'text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.45)]'"
          @click="selectNav('home')"
        >
          <img
            v-if="siteStore.siteLogo"
            :src="siteStore.siteLogo"
            :alt="siteStore.siteName"
            class="size-5 object-contain rounded"
          />
          <span class="truncate max-w-[8rem]">{{ siteStore.siteName }}</span>
        </button>

        <!-- Desktop Subtle Site Name -->
        <button
          type="button"
          class="hidden sm:inline-flex items-center gap-1.5 bg-transparent border-0 p-0.5 text-xs font-medium tracking-tight opacity-85 hover:opacity-100 transition-opacity cursor-pointer shrink-0"
          :class="isLight ? 'text-zinc-900' : 'text-white [text-shadow:0_1px_6px_rgba(0,0,0,0.5)]'"
          @click="selectNav('home')"
        >
          <span>{{ siteStore.siteName }}</span>
        </button>

        <!-- Right: Edit Done OR Daily Quote -->
        <div class="flex items-center gap-2 min-w-0 max-w-[65%] sm:max-w-[55%]">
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
                : 'text-white/80 hover:text-white [text-shadow:0_1px_6px_rgba(0,0,0,0.5)]'
            "
            title="每日一言 · 点击切换下一句"
            @click="nextQuote"
          >
            <Sparkles class="size-3 shrink-0 opacity-75" />
            <span class="truncate">{{ currentQuote }}</span>
          </button>
        </div>
      </header>

      <!-- Scrollable Workspace Content -->
      <main
        ref="scrollContainerRef"
        class="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col"
      >
        <div
          class="w-full max-w-[72rem] mx-auto px-4 sm:px-6 lg:px-8 flex-1 flex flex-col"
          :class="
            wallpaperStore.cleanMode
              ? 'justify-center py-12'
              : activeNav === 'home'
                ? 'pt-2 sm:pt-6 pb-20 sm:pb-12 sm:justify-center'
                : 'pt-3 sm:pt-6 pb-24 sm:pb-12'
          "
        >
          <!-- Clean Wallpaper Mode: Only Clock -->
          <div v-if="wallpaperStore.cleanMode" class="w-full flex flex-col items-center">
            <DesktopClockWidget v-if="wallpaperStore.config.clockEnabled" size="full" />
          </div>

          <!-- ==================== VIEW A: 首页插件桌面 ==================== -->
          <div v-else-if="activeNav === 'home'" class="w-full flex flex-col">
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
                :icon-mode="bookmarkIconMode"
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

          <!-- ==================== VIEW B: 一级分类 · iOS 图标书签页 ==================== -->
          <div v-else class="w-full flex flex-col space-y-5 sm:space-y-6">
            <!-- Compact Centered Search Pill -->
            <div class="w-full flex justify-center">
              <div class="w-full max-w-[34rem]">
                <DesktopSearch
                  v-model="searchQuery"
                  :borderless="true"
                  @open-command-palette="emit('openCommandPalette')"
                />
              </div>
            </div>

            <!-- Live Cross-Category Search Results -->
            <template v-if="searchQuery.trim()">
              <div class="flex items-center justify-center gap-2">
                <span
                  class="text-xs font-semibold"
                  :class="isLight ? 'text-zinc-800' : 'text-white/90 [text-shadow:0_1px_4px_rgba(0,0,0,0.45)]'"
                >
                  全站书签匹配
                </span>
                <span class="text-[11px] font-mono" :class="isLight ? 'text-zinc-600' : 'text-white/65'">
                  ({{ filteredSearchBookmarks.length }})
                </span>
              </div>
              <DesktopBookmarks
                v-if="filteredSearchBookmarks.length > 0"
                :bookmarks="filteredSearchBookmarks"
                :is-logged-in="isLoggedIn"
                :icon-mode="bookmarkIconMode"
                @copy="(bm) => emit('copyBookmark', bm)"
                @edit="(bm) => emit('editBookmark', bm)"
                @delete="(bm) => emit('deleteBookmark', bm)"
                @reorder="(items) => emit('reorderBookmarks', items)"
              />
              <div v-else class="py-12 flex flex-col items-center justify-center text-center">
                <FolderOpen class="size-8 mb-2 stroke-[1.5]" :class="isLight ? 'text-zinc-500/70' : 'text-white/50'" />
                <p class="text-xs m-0" :class="isLight ? 'text-zinc-600' : 'text-white/70'">
                  未找到匹配书签，按 Enter 可直接使用搜索引擎检索
                </p>
              </div>
            </template>

            <!-- Category Sub-Pills & Unified iOS Icon Grid -->
            <template v-else>
              <!-- Category Title + Icon Style Switcher + Add -->
              <div class="flex flex-wrap items-center justify-between gap-2.5">
                <div v-if="activeTopCategory" class="flex items-center gap-2">
                  <span
                    class="size-7 rounded-xl backdrop-blur-md flex items-center justify-center shrink-0 border"
                    :class="
                      isLight
                        ? 'bg-white/65 border-black/[0.08] text-zinc-800'
                        : 'bg-white/[0.14] border-white/[0.18] text-white'
                    "
                  >
                    <CategorySolidIcon :icon="activeTopCategory.icon" class="size-3.5" />
                  </span>
                  <h2
                    class="text-sm sm:text-[15px] font-semibold tracking-tight m-0"
                    :class="
                      isLight
                        ? 'text-zinc-900 [text-shadow:0_1px_4px_rgba(255,255,255,0.65)]'
                        : 'text-white [text-shadow:0_1px_6px_rgba(0,0,0,0.55)]'
                    "
                  >
                    {{ activeTopCategory.name }}
                  </h2>
                </div>

                <div class="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    class="h-7 px-2.5 rounded-full backdrop-blur-md text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    :class="
                      isLight
                        ? 'bg-white/65 hover:bg-white/85 border-black/[0.08] text-zinc-700'
                        : 'bg-white/[0.12] hover:bg-white/[0.2] border-white/[0.16] text-white/90'
                    "
                    title="切换书签图标风格（网站图标 / 统一渐变字母）"
                    @click="toggleBookmarkIconMode"
                  >
                    <Palette class="size-3 shrink-0" />
                    <span>{{ bookmarkIconMode === 'auto' ? '网站图标' : '渐变字母' }}</span>
                  </button>

                  <button
                    v-if="isLoggedIn"
                    type="button"
                    class="h-7 px-2.5 rounded-full backdrop-blur-md text-[11px] font-medium border inline-flex items-center gap-1 transition-colors cursor-pointer"
                    :class="
                      isLight
                        ? 'bg-white/65 hover:bg-white/85 border-black/[0.08] text-zinc-800'
                        : 'bg-white/[0.14] hover:bg-white/[0.24] border-white/[0.18] text-white'
                    "
                    @click="emit('addBookmark')"
                  >
                    <Plus class="size-3.5" />
                    <span>新增</span>
                  </button>
                </div>
              </div>

              <!-- Subcategory Frosted Pills -->
              <div
                v-if="currentSubCategories.length > 0"
                class="flex items-center gap-1.5 overflow-x-auto touch-pan-x scrollbar-none py-0.5"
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

              <!-- Bookmarks iOS Icon Grid -->
              <div v-if="loading" class="py-16 flex flex-col items-center justify-center gap-2">
                <Loader2 class="size-6 animate-spin" :class="isLight ? 'text-zinc-600' : 'text-white/75'" />
                <span class="text-xs" :class="isLight ? 'text-zinc-600' : 'text-white/75'">正在加载书签...</span>
              </div>

              <DesktopBookmarks
                v-else
                :bookmarks="activeGroupBookmarks"
                :is-logged-in="isLoggedIn"
                :icon-mode="bookmarkIconMode"
                :show-add-tile="isLoggedIn"
                @copy="(bm) => emit('copyBookmark', bm)"
                @edit="(bm) => emit('editBookmark', bm)"
                @delete="(bm) => emit('deleteBookmark', bm)"
                @reorder="(items) => emit('reorderBookmarks', items)"
                @add-bookmark="emit('addBookmark')"
              />
            </template>
          </div>
        </div>
      </main>
    </div>

    <!-- ==================== MOBILE FROSTED BOTTOM NAVIGATION BAR (< sm) ==================== -->
    <nav
      v-if="!wallpaperStore.cleanMode"
      class="sm:hidden fixed bottom-0 inset-x-0 z-20 backdrop-blur-2xl border-t px-2 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] flex items-center gap-1 overflow-x-auto touch-pan-x scrollbar-none select-none transition-opacity"
      :class="[
        windowOpen ? 'opacity-0 pointer-events-none' : 'opacity-100',
        isLight
          ? 'bg-white/78 border-black/[0.08] text-zinc-800'
          : 'bg-slate-950/62 border-white/[0.14] text-white',
      ]"
      aria-label="移动端底部导航"
    >
      <button
        type="button"
        class="shrink-0 min-w-[54px] py-1 px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors border-0 cursor-pointer"
        :class="
          activeNav === 'home'
            ? isLight
              ? 'bg-zinc-900/12 text-zinc-950 font-semibold'
              : 'bg-white/22 text-white font-semibold'
            : isLight
              ? 'bg-transparent text-zinc-600'
              : 'bg-transparent text-white/70'
        "
        @click="selectNav('home', $event)"
      >
        <Home class="size-4" />
        <span class="text-[10px] leading-tight">首页</span>
      </button>

      <button
        v-for="cat in topCategories"
        :key="cat.id"
        type="button"
        class="shrink-0 min-w-[54px] py-1 px-2 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors border-0 cursor-pointer"
        :class="
          activeNav === cat.id
            ? isLight
              ? 'bg-zinc-900/12 text-zinc-950 font-semibold'
              : 'bg-white/22 text-white font-semibold'
            : isLight
              ? 'bg-transparent text-zinc-600'
              : 'bg-transparent text-white/70'
        "
        @click="selectNav(cat.id, $event)"
      >
        <CategorySolidIcon :icon="cat.icon" class="size-4" />
        <span class="text-[10px] leading-tight truncate max-w-[52px]">{{ cat.name }}</span>
      </button>
    </nav>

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
          </template>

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
