<script setup lang="ts">
import { ref, computed, onUnmounted, watch } from 'vue';
import type Sortable from 'sortablejs';
import { Copy, Pencil, Trash2, Plus, ExternalLink, FolderOpen, ChevronRight } from 'lucide-vue-next';
import { getAvatarChar, getAvatarColor } from '@/utils/avatar';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useLongPress } from '@/composables/useLongPress';
import { useContextMenu } from '@/composables/useContextMenu';
import type { Bookmark } from '@/types/bookmark';

const props = defineProps<{
  bookmarks: Bookmark[];
  isLoggedIn: boolean;
  showAddTile?: boolean;
  solidPage?: boolean;
}>();

const emit = defineEmits<{
  copy: [bm: Bookmark];
  edit: [bm: Bookmark];
  delete: [bm: Bookmark];
  reorder: [items: Bookmark[]];
  addBookmark: [];
}>();

const wallpaperStore = useWallpaperStore();
const style = computed(() => wallpaperStore.config.homeBookmarkStyle);
const isLight = computed(() => wallpaperStore.isLightWallpaper);
const useDarkGlass = computed(() => !wallpaperStore.isLightWallpaper);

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

function formatHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

// Drag-and-drop sorting
const gridRef = ref<HTMLElement | null>(null);
let sortable: Sortable | null = null;
let isDragging = false;
let sortSeq = 0;
let suppressNextBmClick = false;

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
const {
  isOpen: menuOpen,
  x: menuX,
  y: menuY,
  data: menuBookmark,
  openAt: openMenuAt,
  close: closeMenu,
} = useContextMenu<Bookmark>({
  width: 156,
  height: () => (props.isLoggedIn ? 156 : 84),
});

function openMenu(e: MouseEvent, bm: Bookmark) {
  e.preventDefault();
  e.stopPropagation();
  openMenuAt(e.clientX, e.clientY, bm);
}

const bmLongPress = useLongPress<Bookmark>({
  delay: 480,
  moveThreshold: 8,
  onLongPress: (x, y, bm) => {
    suppressNextBmClick = true;
    openMenuAt(x, y, bm);
  },
});
const clearBmLongPress = bmLongPress.cancel;
const onBmTouchStart = bmLongPress.onTouchStart;
const onBmTouchMove = bmLongPress.onTouchMove;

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
  () => props.bookmarks,
  (list) => {
    const keys = Object.keys(failedIcons.value);
    if (keys.length === 0) return;
    const valid = new Set(list.map((b) => String(b.id)));
    for (const k of keys) {
      if (!valid.has(k)) delete failedIcons.value[Number(k)];
    }
  }
);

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
    <p class="text-xs m-0" :class="isLight ? 'text-zinc-600' : 'text-white/60'">当前分组暂无书签</p>
  </div>

  <!-- 1. 纯净实体书签页卡片风格（参考图：纯白/深炭圆角卡片 + 左图标 + 中标题简介 + 右圆箭头） -->
  <div
    v-else-if="solidPage"
    ref="gridRef"
    class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 sm:gap-3.5"
    @pointerenter="ensureSortable"
    @touchstart.passive="ensureSortable"
  >
    <div
      v-for="bm in bookmarks"
      :key="bm.id"
      role="link"
      tabindex="0"
      class="bm-draggable-item group flex items-center gap-2.5 sm:gap-3 px-2.5 py-2.5 sm:px-4 sm:py-3.5 rounded-xl border transition-all duration-150 cursor-pointer select-none overflow-hidden hover:-translate-y-0.5 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 [contain:layout_style]"
      :class="
        useDarkGlass
          ? 'bg-[#1a1d24] hover:bg-[#1f232c] border-white/[0.07] hover:border-white/[0.14] text-zinc-100 shadow-[0_1px_3px_rgba(0,0,0,0.2)] hover:shadow-[0_6px_18px_rgba(0,0,0,0.32)]'
          : 'bg-white border-zinc-200/70 hover:border-zinc-300/90 text-zinc-900 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:shadow-[0_6px_18px_rgba(15,23,42,0.08)]'
      "
      :title="bm.description ? `${bm.title} — ${bm.description}` : bm.title"
      @click="openUrl(bm, true)"
      @auxclick.middle.prevent="openUrl(bm, true)"
      @keydown.enter.prevent="openUrl(bm, true)"
      @contextmenu="openMenu($event, bm)"
      @touchstart.passive="onBmTouchStart($event, bm)"
      @touchmove.passive="onBmTouchMove"
      @touchend="clearBmLongPress"
      @touchcancel="clearBmLongPress"
    >
      <div class="size-7 rounded-md flex items-center justify-center overflow-hidden shrink-0">
        <img
          v-if="!failedIcons[bm.id]"
          :src="getFaviconSrc(bm)"
          :alt="bm.title"
          class="size-6 object-contain rounded"
          loading="lazy"
          decoding="async"
          @error="failedIcons[bm.id] = true"
        />
        <div
          v-else
          class="size-6 rounded-md flex items-center justify-center text-white text-[11px] font-semibold uppercase"
          :style="{ backgroundColor: getAvatarColor(bm.title || bm.url) }"
        >
          {{ getAvatarChar(bm.title, bm.url) }}
        </div>
      </div>

      <div class="flex-1 min-w-0">
        <div class="text-[13px] font-semibold truncate leading-snug">{{ bm.title }}</div>
        <div
          class="text-[11px] truncate mt-0.5 leading-snug"
          :class="useDarkGlass ? 'text-zinc-400' : 'text-zinc-500'"
        >
          {{ bm.description || formatHost(bm.url) }}
        </div>
      </div>

      <span
        class="hidden sm:flex size-5 rounded-full border items-center justify-center shrink-0 transition-all duration-150 group-hover:translate-x-0.5"
        :class="
          useDarkGlass
            ? 'border-white/[0.1] text-zinc-500 group-hover:text-zinc-200 group-hover:border-white/[0.22]'
            : 'border-zinc-200/90 text-zinc-400 group-hover:text-zinc-700 group-hover:border-zinc-300'
        "
      >
        <ChevronRight class="size-3" />
      </span>
    </div>
  </div>

  <!-- 2. iTab 图标瓷砖模式 (Icons Mode，用于首页搜索结果) -->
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
        class="size-[3.25rem] sm:size-[3.75rem] rounded-xl flex items-center justify-center overflow-hidden transition-all duration-200 ease-out group-hover:-translate-y-1 group-active:scale-95 shadow-sm border"
        :class="
          useDarkGlass
            ? 'bg-zinc-900/92 border-white/[0.14]'
            : 'bg-white/96 border-black/[0.08]'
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
            ? 'bg-white/40 border-zinc-500/35 text-zinc-600 group-hover:bg-white/60'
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
      class="bm-draggable-item group flex items-center gap-3 rounded-lg border hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-150 cursor-pointer select-none overflow-hidden shadow-xs hover:shadow-md hover:border-primary/45"
      :class="[
        style === 'list' ? 'px-3.5 py-2.5' : style === 'compact' ? 'px-3 py-2' : 'px-3.5 py-3',
        useDarkGlass
          ? 'bg-zinc-900/92 hover:bg-zinc-900 border-white/[0.12] text-zinc-100'
          : 'bg-white/96 hover:bg-white border-black/[0.08] text-zinc-900',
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
        class="rounded-md flex items-center justify-center overflow-hidden shrink-0"
        :class="[
          style === 'cards' ? 'size-9' : 'size-7',
          useDarkGlass ? 'bg-white/[0.08]' : 'bg-zinc-100',
        ]"
      >
        <img
          v-if="!failedIcons[bm.id]"
          :src="getFaviconSrc(bm)"
          :alt="bm.title"
          :class="style === 'cards' ? 'size-5' : 'size-4'"
          class="object-contain rounded"
          loading="lazy"
          decoding="async"
          @error="failedIcons[bm.id] = true"
        />
        <div
          v-else
          class="w-full h-full flex items-center justify-center text-white text-xs font-semibold uppercase"
          :style="{ backgroundColor: getAvatarColor(bm.title || bm.url) }"
        >
          {{ getAvatarChar(bm.title, bm.url) }}
        </div>
      </div>

      <div class="flex-1 min-w-0">
        <div class="text-[13px] font-semibold truncate leading-snug">{{ bm.title }}</div>
        <div
          v-if="style !== 'compact'"
          class="text-[11px] truncate mt-0.5 leading-snug"
          :class="useDarkGlass ? 'text-zinc-400' : 'text-zinc-500'"
        >
          {{ bm.description || formatHost(bm.url) }}
        </div>
      </div>
    </div>

    <button
      v-if="isLoggedIn && showAddTile"
      type="button"
      class="flex items-center justify-center gap-1.5 rounded-xl border border-dashed backdrop-blur-md transition-colors cursor-pointer px-3 py-2.5 text-xs font-medium"
      :class="
        isLight
          ? 'bg-white/40 border-zinc-500/30 text-zinc-700 hover:bg-white/60'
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
