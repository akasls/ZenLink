<script setup lang="ts">
import { ref, computed, onUnmounted, watch } from 'vue';
import type Sortable from 'sortablejs';
import { Copy, Pencil, Trash2, Plus, ExternalLink, FolderOpen } from 'lucide-vue-next';
import { getAvatarChar, getAvatarColor } from '@/utils/avatar';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useThemeStore } from '@/stores/theme';
import type { Bookmark } from '@/components/BookmarkCard.vue';

const props = defineProps<{
  bookmarks: Bookmark[];
  isLoggedIn: boolean;
  showAddTile?: boolean;
}>();

const emit = defineEmits<{
  copy: [bm: Bookmark];
  edit: [bm: Bookmark];
  delete: [bm: Bookmark];
  reorder: [items: Bookmark[]];
  addBookmark: [];
}>();

const wallpaperStore = useWallpaperStore();
const themeStore = useThemeStore();
const style = computed(() => wallpaperStore.config.homeBookmarkStyle);
const isLight = computed(() => wallpaperStore.isLightWallpaper);
const useDarkGlass = computed(() => !wallpaperStore.isLightWallpaper || themeStore.isDark);

const failedIcons = ref<Record<number, boolean>>({});

function getFaviconSrc(bm: Bookmark): string {
  const fav = (bm.favicon || '').trim();
  if (
    fav &&
    (fav.startsWith('/api/') ||
      /^data:image\/(png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon);base64,/i.test(fav))
  ) {
    return fav;
  }
  const params = new URLSearchParams();
  if (bm.url) params.set('url', bm.url);
  if (fav && /^https?:\/\//i.test(fav)) params.set('icon', fav);
  if (bm.title) params.set('title', bm.title);
  return `/api/favicon?${params.toString()}`;
}

function isSafeProtocol(url: string): boolean {
  return /^https?:\/\//i.test((url || '').trim());
}

// Drag-and-drop sorting
const gridRef = ref<HTMLElement | null>(null);
let sortable: Sortable | null = null;
let isDragging = false;
let sortSeq = 0;
let suppressNextBmClick = false;
let bmLpTimer: ReturnType<typeof setTimeout> | null = null;
let bmLpX = 0;
let bmLpY = 0;

function clearBmLongPress() {
  if (bmLpTimer) {
    clearTimeout(bmLpTimer);
    bmLpTimer = null;
  }
}

function openUrl(bm: Bookmark, newTab = true) {
  if (isDragging || suppressNextBmClick || !isSafeProtocol(bm.url)) {
    suppressNextBmClick = false;
    return;
  }
  if (newTab) {
    window.open(bm.url, '_blank', 'noopener,noreferrer');
  } else {
    window.location.href = bm.url;
  }
}

// Single lightweight context menu
const menuOpen = ref(false);
const menuX = ref(0);
const menuY = ref(0);
const menuBookmark = ref<Bookmark | null>(null);
let menuBound = false;

function closeMenu() {
  menuOpen.value = false;
  menuBookmark.value = null;
  if (menuBound && typeof window !== 'undefined') {
    window.removeEventListener('click', closeMenu);
    window.removeEventListener('scroll', closeMenu, true);
    window.removeEventListener('resize', closeMenu);
    window.removeEventListener('keydown', onEsc);
    window.removeEventListener('zenlink:close-desktop-menus', closeMenu);
    menuBound = false;
  }
}

function onEsc(e: KeyboardEvent) {
  if (e.key === 'Escape') closeMenu();
}

function openMenuAt(clientX: number, clientY: number, bm: Bookmark) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zenlink:close-desktop-menus'));
  }
  const menuW = 156;
  const menuH = props.isLoggedIn ? 156 : 84;
  menuX.value = Math.min(clientX, Math.max(8, window.innerWidth - menuW - 8));
  menuY.value = Math.min(clientY, Math.max(8, window.innerHeight - menuH - 8));
  menuBookmark.value = bm;
  menuOpen.value = true;
  if (!menuBound && typeof window !== 'undefined') {
    menuBound = true;
    window.addEventListener('click', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('keydown', onEsc);
    window.addEventListener('zenlink:close-desktop-menus', closeMenu);
  }
}

function openMenu(e: MouseEvent, bm: Bookmark) {
  e.preventDefault();
  e.stopPropagation();
  openMenuAt(e.clientX, e.clientY, bm);
}

function onBmTouchStart(e: TouchEvent, bm: Bookmark) {
  if (e.touches.length !== 1) return;
  const t = e.touches[0];
  bmLpX = t.clientX;
  bmLpY = t.clientY;
  clearBmLongPress();
  bmLpTimer = setTimeout(() => {
    bmLpTimer = null;
    suppressNextBmClick = true;
    try {
      navigator.vibrate?.(12);
    } catch {}
    openMenuAt(bmLpX, bmLpY, bm);
  }, 480);
}

function onBmTouchMove(e: TouchEvent) {
  if (!bmLpTimer || e.touches.length !== 1) return;
  const t = e.touches[0];
  if (Math.hypot(t.clientX - bmLpX, t.clientY - bmLpY) > 8) {
    clearBmLongPress();
  }
}

function handleAction(action: 'current' | 'copy' | 'edit' | 'delete') {
  const target = menuBookmark.value;
  closeMenu();
  if (!target) return;
  if (action === 'current') openUrl(target, false);
  else if (action === 'copy') emit('copy', target);
  else if (action === 'edit') emit('edit', target);
  else emit('delete', target);
}

async function ensureSortable() {
  if (sortable || !gridRef.value || !props.isLoggedIn) return;
  const seq = ++sortSeq;
  const { default: SortableLib } = await import('sortablejs');
  if (seq !== sortSeq || sortable || !gridRef.value || !props.isLoggedIn) return;
  sortable = SortableLib.create(gridRef.value, {
    animation: 180,
    draggable: '.bm-draggable-item',
    ghostClass: 'opacity-40',
    delay: 120,
    delayOnTouchOnly: true,
    onStart: () => {
      isDragging = true;
      closeMenu();
    },
    onEnd: (evt) => {
      setTimeout(() => {
        isDragging = false;
      }, 150);
      if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
      const items = [...props.bookmarks];
      const [moved] = items.splice(evt.oldIndex, 1);
      if (!moved) return;
      items.splice(evt.newIndex, 0, moved);
      emit('reorder', items);
    },
  });
}

function destroySortable() {
  sortSeq++;
  sortable?.destroy();
  sortable = null;
}

watch(
  [() => props.isLoggedIn, style],
  () => {
    destroySortable();
  }
);

onUnmounted(() => {
  destroySortable();
  clearBmLongPress();
  closeMenu();
});
</script>

<template>
  <div v-if="bookmarks.length === 0 && !showAddTile" class="py-12 flex flex-col items-center justify-center text-center">
    <FolderOpen class="size-8 mb-2 stroke-[1.5]" :class="isLight ? 'text-zinc-500/70' : 'text-white/50'" />
    <p class="text-xs m-0" :class="isLight ? 'text-zinc-600' : 'text-white/65'">当前分组暂无书签</p>
  </div>

  <!-- 1. iTab 图标瓷砖模式 (Icons Mode) -->
  <div
    v-else-if="style === 'icons'"
    ref="gridRef"
    class="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-7 lg:grid-cols-8 xl:grid-cols-9 gap-x-3 gap-y-5 sm:gap-x-4 sm:gap-y-6"
    @pointerenter="ensureSortable"
    @touchstart.passive="ensureSortable"
  >
    <button
      v-for="bm in bookmarks"
      :key="bm.id"
      type="button"
      class="bm-draggable-item group flex flex-col items-center gap-2 select-none cursor-pointer bg-transparent border-0 p-0 outline-none"
      :title="bm.description ? `${bm.title} — ${bm.description}` : bm.title"
      @click="openUrl(bm, true)"
      @contextmenu="openMenu($event, bm)"
      @touchstart.passive="onBmTouchStart($event, bm)"
      @touchmove.passive="onBmTouchMove"
      @touchend="clearBmLongPress"
      @touchcancel="clearBmLongPress"
    >
      <div
        class="size-[3.25rem] sm:size-[3.75rem] rounded-[16px] backdrop-blur-xl border flex items-center justify-center overflow-hidden transition-all duration-200 ease-out group-hover:-translate-y-1 group-active:scale-95"
        :class="
          themeStore.isDark
            ? 'bg-zinc-900/75 border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.34)] group-hover:bg-zinc-800/85'
            : 'bg-white/90 border-white/50 shadow-[0_6px_20px_rgba(0,0,0,0.14)] group-hover:bg-white group-hover:shadow-[0_14px_28px_rgba(0,0,0,0.2)]'
        "
      >
        <img
          v-if="!failedIcons[bm.id]"
          :src="getFaviconSrc(bm)"
          :alt="bm.title"
          class="size-7 sm:size-8 object-contain rounded-lg"
          loading="lazy"
          decoding="async"
          @error="failedIcons[bm.id] = true"
        />
        <div
          v-else
          class="size-9 rounded-xl flex items-center justify-center text-white text-sm font-semibold uppercase"
          :style="{ backgroundColor: getAvatarColor(bm.title || bm.url) }"
        >
          {{ getAvatarChar(bm.title, bm.url) }}
        </div>
      </div>

      <span
        class="w-full max-w-[5.25rem] text-center text-[11px] sm:text-xs font-medium truncate leading-tight"
        :class="
          isLight
            ? 'text-zinc-800/95'
            : 'text-white/95 drop-shadow-[0_1px_4px_rgba(0,0,0,0.55)]'
        "
      >
        {{ bm.title }}
      </span>
    </button>

    <!-- Admin Quick Add Tile -->
    <button
      v-if="isLoggedIn && showAddTile"
      type="button"
      class="group flex flex-col items-center gap-2 select-none cursor-pointer bg-transparent border-0 p-0 outline-none"
      title="添加书签"
      @click="emit('addBookmark')"
    >
      <div
        class="size-[3.25rem] sm:size-[3.75rem] rounded-[16px] backdrop-blur-md border border-dashed flex items-center justify-center transition-all duration-200 group-hover:-translate-y-1"
        :class="
          isLight
            ? 'bg-white/40 border-zinc-500/35 text-zinc-600 group-hover:bg-white/65'
            : 'bg-white/[0.08] border-white/25 text-white/75 group-hover:bg-white/[0.14]'
        "
      >
        <Plus class="size-5" />
      </div>
      <span
        class="text-[11px] sm:text-xs font-medium opacity-80"
        :class="isLight ? 'text-zinc-700' : 'text-white/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.5)]'"
      >
        添加
      </span>
    </button>
  </div>

  <!-- 2. 毛玻璃卡片 / 紧凑卡片 / 列表模式 -->
  <div
    v-else
    ref="gridRef"
    :class="
      style === 'list'
        ? 'grid grid-cols-1 md:grid-cols-2 gap-2'
        : style === 'compact'
          ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-2.5'
          : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3'
    "
    @pointerenter="ensureSortable"
    @touchstart.passive="ensureSortable"
  >
    <div
      v-for="bm in bookmarks"
      :key="bm.id"
      class="bm-draggable-item zen-os-glass group flex items-center gap-2.5 rounded-xl backdrop-blur-xl border hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-150 cursor-pointer select-none overflow-hidden"
      :class="[
        style === 'list' ? 'px-3 py-2' : style === 'compact' ? 'px-2.5 py-2' : 'px-3.5 py-2.5',
        useDarkGlass ? 'dark text-foreground' : 'text-foreground',
      ]"
      :title="bm.description ? `${bm.title} — ${bm.description}` : bm.title"
      @click="openUrl(bm, true)"
      @contextmenu="openMenu($event, bm)"
      @touchstart.passive="onBmTouchStart($event, bm)"
      @touchmove.passive="onBmTouchMove"
      @touchend="clearBmLongPress"
      @touchcancel="clearBmLongPress"
    >
      <div
        class="rounded-lg bg-foreground/[0.06] flex items-center justify-center overflow-hidden shrink-0"
        :class="style === 'cards' ? 'size-8' : 'size-6'"
      >
        <img
          v-if="!failedIcons[bm.id]"
          :src="getFaviconSrc(bm)"
          :alt="bm.title"
          :class="style === 'cards' ? 'size-[1.125rem]' : 'size-3.5'"
          class="object-contain rounded"
          loading="lazy"
          decoding="async"
          @error="failedIcons[bm.id] = true"
        />
        <div
          v-else
          class="w-full h-full flex items-center justify-center text-white text-[10px] font-semibold uppercase"
          :style="{ backgroundColor: getAvatarColor(bm.title || bm.url) }"
        >
          {{ getAvatarChar(bm.title, bm.url) }}
        </div>
      </div>

      <div class="flex-1 min-w-0">
        <div class="text-xs font-semibold text-foreground/90 truncate">{{ bm.title }}</div>
        <div v-if="style !== 'compact'" class="text-[11px] text-muted-foreground truncate mt-0.5">
          {{ bm.description || bm.url }}
        </div>
      </div>
    </div>

    <button
      v-if="isLoggedIn && showAddTile"
      type="button"
      class="flex items-center justify-center gap-1.5 rounded-xl border border-dashed backdrop-blur-md transition-colors cursor-pointer px-3 py-2.5 text-xs font-medium"
      :class="
        isLight
          ? 'bg-white/40 border-zinc-500/30 text-zinc-700 hover:bg-white/65'
          : 'bg-white/[0.08] border-white/25 text-white/80 hover:bg-white/[0.14]'
      "
      @click="emit('addBookmark')"
    >
      <Plus class="size-3.5" />
      <span>添加书签</span>
    </button>
  </div>

  <!-- Right-Click Context Menu -->
  <Teleport to="body">
    <Transition name="zen-menu-pop">
    <div
      v-if="menuOpen && menuBookmark"
      class="zen-os-menu fixed z-50 w-44 rounded-xl border p-1.5 text-popover-foreground select-none"
      :style="{ left: `${menuX}px`, top: `${menuY}px` }"
      @click.stop
      @contextmenu.prevent
    >
      <div class="px-2 py-1 text-[11px] font-medium text-muted-foreground truncate">
        {{ menuBookmark.title }}
      </div>
      <button
        type="button"
        class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
        @click="handleAction('current')"
      >
        <ExternalLink class="size-3.5 text-muted-foreground" />
        <span>当前页打开</span>
      </button>
      <button
        type="button"
        class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
        @click="handleAction('copy')"
      >
        <Copy class="size-3.5 text-muted-foreground" />
        <span>复制链接</span>
      </button>
      <template v-if="isLoggedIn">
        <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />
        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="handleAction('edit')"
        >
          <Pencil class="size-3.5 text-muted-foreground" />
          <span>编辑书签</span>
        </button>
        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-destructive hover:bg-destructive/15 transition-colors cursor-pointer text-left"
          @click="handleAction('delete')"
        >
          <Trash2 class="size-3.5 text-destructive" />
          <span>删除书签</span>
        </button>
      </template>
    </div>
    </Transition>
  </Teleport>
</template>
