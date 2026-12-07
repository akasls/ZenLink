<script setup lang="ts">
import { ref, onUnmounted, watch } from 'vue';
import type Sortable from 'sortablejs';
import BookmarkCard, { type Bookmark, type BookmarkDensity } from './BookmarkCard.vue';
import { Copy, Pencil, Trash2 } from 'lucide-vue-next';

const props = withDefaults(
  defineProps<{
    bookmarks: Bookmark[];
    isLoggedIn: boolean;
    density?: BookmarkDensity;
  }>(),
  {
    density: 'comfortable',
  }
);
const emit = defineEmits<{
  copy: [bookmark: Bookmark];
  edit: [bookmark: Bookmark];
  delete: [bookmark: Bookmark];
  reorder: [bookmarks: Bookmark[]];
}>();

const gridRef = ref<HTMLElement | null>(null);
let sortable: Sortable | null = null;
let isDragging = false;
let sortInitSeq = 0;

// 轻量单实例右键菜单（替代每张书签独立挂载 Radix ContextMenu，消除数百个重型组件卡顿）
const menuOpen = ref(false);
const menuX = ref(0);
const menuY = ref(0);
const menuBookmark = ref<Bookmark | null>(null);
let menuListenersBound = false;

function closeContextMenu() {
  menuOpen.value = false;
  menuBookmark.value = null;
  if (menuListenersBound && typeof window !== 'undefined') {
    window.removeEventListener('click', closeContextMenu);
    window.removeEventListener('scroll', closeContextMenu, true);
    window.removeEventListener('resize', closeContextMenu);
    window.removeEventListener('keydown', onMenuKeydown);
    window.removeEventListener('zenlink:close-bm-menu', closeContextMenu);
    menuListenersBound = false;
  }
}

function onMenuKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') closeContextMenu();
}

function openContextMenu(e: MouseEvent, bm: Bookmark) {
  if (!props.isLoggedIn) return;
  e.preventDefault();
  e.stopPropagation();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zenlink:close-bm-menu'));
  }
  const menuW = 148;
  const menuH = 122;
  const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuW - 8));
  const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuH - 8));
  menuX.value = x;
  menuY.value = y;
  menuBookmark.value = bm;
  menuOpen.value = true;
  if (!menuListenersBound && typeof window !== 'undefined') {
    menuListenersBound = true;
    window.addEventListener('click', closeContextMenu);
    window.addEventListener('scroll', closeContextMenu, true);
    window.addEventListener('resize', closeContextMenu);
    window.addEventListener('keydown', onMenuKeydown);
    window.addEventListener('zenlink:close-bm-menu', closeContextMenu);
  }
}

function handleMenuAction(action: 'copy' | 'edit' | 'delete') {
  const target = menuBookmark.value;
  closeContextMenu();
  if (!target) return;
  if (action === 'copy') emit('copy', target);
  else if (action === 'edit') emit('edit', target);
  else emit('delete', target);
}

function isSafeProtocol(url: string): boolean {
  return /^https?:\/\//i.test((url || '').trim());
}

function open(bm: Bookmark) {
  if (isDragging) return;
  if (!isSafeProtocol(bm.url)) return;
  window.open(bm.url, '_blank', 'noopener,noreferrer');
}

function openInCurrent(bm: Bookmark) {
  if (isDragging) return;
  if (!isSafeProtocol(bm.url)) return;
  window.location.href = bm.url;
}

// 惰性初始化 Sortable：仅当管理员悬停或触摸该分类网格时挂载，避免首屏同时初始化上百个实例
async function ensureSortReady() {
  if (sortable || !gridRef.value || !props.isLoggedIn) return;
  const seq = ++sortInitSeq;
  const { default: SortableLib } = await import('sortablejs');
  if (seq !== sortInitSeq || sortable || !gridRef.value || !props.isLoggedIn) return;
  sortable = SortableLib.create(gridRef.value, {
    animation: 180,
    ghostClass: 'sortable-ghost',
    dragClass: 'sortable-drag',
    chosenClass: 'sortable-chosen',
    delay: 100,
    delayOnTouchOnly: true,
    touchStartThreshold: 5,
    onStart: () => {
      isDragging = true;
      closeContextMenu();
    },
    onEnd: (evt) => {
      setTimeout(() => { isDragging = false; }, 150);
      if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
      const items = [...props.bookmarks];
      const [m] = items.splice(evt.oldIndex, 1);
      items.splice(evt.newIndex, 0, m);
      emit('reorder', items);
    },
  });
}

function destroySort() {
  sortInitSeq++;
  sortable?.destroy();
  sortable = null;
}

watch(
  () => props.isLoggedIn,
  (loggedIn) => {
    if (!loggedIn) {
      destroySort();
      closeContextMenu();
    }
  }
);

onUnmounted(() => {
  destroySort();
  closeContextMenu();
});
</script>

<template>
  <div
    ref="gridRef"
    :class="
      density === 'list'
        ? 'grid grid-cols-1 md:grid-cols-2 gap-1.5 sm:gap-2'
        : density === 'compact'
          ? 'grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(10.625rem,1fr))] gap-2 sm:gap-3'
          : 'grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(12.8125rem,1fr))] gap-x-3 gap-y-3 sm:gap-x-7 sm:gap-y-5'
    "
    @pointerenter="ensureSortReady"
    @touchstart.passive="ensureSortReady"
  >
    <BookmarkCard
      v-for="bm in bookmarks"
      :key="bm.id"
      v-memo="[bm.title, bm.url, bm.description, bm.favicon, bm.is_private, density]"
      :bookmark="bm"
      :density="density"
      @click="open(bm)"
      @open-current="openInCurrent(bm)"
      @contextmenu="openContextMenu"
    />

    <Teleport to="body">
      <div
        v-if="menuOpen && menuBookmark"
        class="fixed z-50 w-36 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95 duration-100"
        :style="{ left: `${menuX}px`, top: `${menuY}px` }"
        @click.stop
        @contextmenu.prevent
      >
        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-sm px-2 py-1.5 text-xs hover:bg-accent hover:text-accent-foreground transition-colors cursor-pointer text-left"
          @click="handleMenuAction('copy')"
        >
          <Copy class="h-3.5 w-3.5 text-muted-foreground" />
          <span>复制链接</span>
        </button>
        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-sm px-2 py-1.5 text-xs hover:bg-accent hover:text-accent-foreground transition-colors cursor-pointer text-left"
          @click="handleMenuAction('edit')"
        >
          <Pencil class="h-3.5 w-3.5 text-muted-foreground" />
          <span>编辑书签</span>
        </button>
        <div class="my-1 h-px bg-border" />
        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-sm px-2 py-1.5 text-xs text-destructive hover:bg-destructive/10 transition-colors cursor-pointer text-left"
          @click="handleMenuAction('delete')"
        >
          <Trash2 class="h-3.5 w-3.5 text-destructive" />
          <span>删除书签</span>
        </button>
      </div>
    </Teleport>
  </div>
</template>
