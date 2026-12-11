<script setup lang="ts">
import { ref, computed, onUnmounted, watch } from 'vue';
import type Sortable from 'sortablejs';
import { Copy, Pencil, Trash2, Plus, ExternalLink, FolderOpen } from 'lucide-vue-next';
import BookmarkSquircleIcon from './BookmarkSquircleIcon.vue';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useLongPress } from '@/composables/useLongPress';
import { useContextMenu } from '@/composables/useContextMenu';
import type { Bookmark } from '@/types/bookmark';

const props = withDefaults(
  defineProps<{
    bookmarks: Bookmark[];
    isLoggedIn: boolean;
    showAddTile?: boolean;
    iconMode?: 'auto' | 'monogram';
  }>(),
  {
    showAddTile: false,
    iconMode: 'auto',
  }
);

const emit = defineEmits<{
  copy: [bm: Bookmark];
  edit: [bm: Bookmark];
  delete: [bm: Bookmark];
  reorder: [items: Bookmark[]];
  addBookmark: [];
}>();

const wallpaperStore = useWallpaperStore();
const isLight = computed(() => wallpaperStore.isLightWallpaper);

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
  () => props.isLoggedIn,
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
  <div v-if="bookmarks.length === 0 && !showAddTile" class="py-14 flex flex-col items-center justify-center text-center">
    <FolderOpen class="size-8 mb-2 stroke-[1.5]" :class="isLight ? 'text-zinc-600/75' : 'text-white/55'" />
    <p class="text-xs m-0" :class="isLight ? 'text-zinc-700' : 'text-white/70'">当前分组暂无书签</p>
  </div>

  <!-- Unified iOS Squircle Icon Grid -->
  <div
    v-else
    ref="gridRef"
    class="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-7 lg:grid-cols-8 xl:grid-cols-9 gap-x-3 gap-y-5 sm:gap-x-5 sm:gap-y-6"
    @pointerenter="ensureSortable"
    @touchstart.passive="ensureSortable"
  >
    <button
      v-for="bm in bookmarks"
      :key="bm.id"
      type="button"
      class="bm-draggable-item group flex flex-col items-center gap-2 select-none cursor-pointer bg-transparent border-0 p-0 outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-2xl [contain:layout_style]"
      :title="bm.description ? `${bm.title} — ${bm.description}` : `${bm.title} (${formatHost(bm.url)})`"
      @click="openUrl(bm, true)"
      @auxclick.middle.prevent="openUrl(bm, true)"
      @contextmenu="openMenu($event, bm)"
      @touchstart.passive="onBmTouchStart($event, bm)"
      @touchmove.passive="onBmTouchMove"
      @touchend="clearBmLongPress"
      @touchcancel="clearBmLongPress"
    >
      <BookmarkSquircleIcon :bookmark="bm" :mode="iconMode" />

      <span
        class="w-full max-w-[4.75rem] sm:max-w-[5.25rem] text-center text-[11px] sm:text-xs font-medium truncate leading-tight text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.88),0_0_8px_rgba(0,0,0,0.45)]"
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
        class="size-[3.5rem] sm:size-[3.75rem] rounded-[16px] backdrop-blur-md border border-dashed flex items-center justify-center transition-all duration-200 group-hover:-translate-y-1"
        :class="
          isLight
            ? 'bg-white/45 border-zinc-500/35 text-zinc-700 group-hover:bg-white/70'
            : 'bg-white/[0.1] border-white/25 text-white/80 group-hover:bg-white/[0.18]'
        "
      >
        <Plus class="size-5" />
      </div>
      <span
        class="text-[11px] sm:text-xs font-medium text-white/95 [text-shadow:0_1px_3px_rgba(0,0,0,0.85),0_0_8px_rgba(0,0,0,0.4)]"
      >
        添加
      </span>
    </button>
  </div>

  <!-- Right-Click / Mobile Long-Press Context Menu -->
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
