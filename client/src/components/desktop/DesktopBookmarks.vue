<script setup lang="ts">
import { ref, computed, onUnmounted, watch } from 'vue';
import type Sortable from 'sortablejs';
import {
  Copy,
  Pencil,
  Trash2,
  Plus,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  FolderOutput,
  X,
} from 'lucide-vue-next';
import BookmarkSquircleIcon from './BookmarkSquircleIcon.vue';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useLongPress } from '@/composables/useLongPress';
import { useContextMenu } from '@/composables/useContextMenu';
import type { Bookmark } from '@/types/bookmark';

export interface BookmarkFolder {
  id: string;
  name: string;
  bookmarkIds: number[];
}

const FOLDERS_STORAGE_KEY = 'zl_bm_folders_v1';

const props = withDefaults(
  defineProps<{
    bookmarks: Bookmark[];
    isLoggedIn: boolean;
    showAddTile?: boolean;
    scopeKey?: string;
  }>(),
  {
    showAddTile: false,
    scopeKey: 'default',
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

// ===== Local Persistent iOS Bookmark Folders =====
function loadAllFolders(): Record<string, BookmarkFolder[]> {
  try {
    const raw = localStorage.getItem(FOLDERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

const allFolders = ref<Record<string, BookmarkFolder[]>>(loadAllFolders());
const activeFolderId = ref<string | null>(null);
const pickingForFolder = ref(false);

function persistFolders() {
  try {
    localStorage.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(allFolders.value));
  } catch {}
}

const currentFolders = computed<BookmarkFolder[]>(() => {
  if (!props.scopeKey || props.scopeKey === 'search') return [];
  return allFolders.value[props.scopeKey] || [];
});

const bookmarkById = computed(() => {
  const map = new Map<number, Bookmark>();
  for (const bm of props.bookmarks) {
    map.set(bm.id, bm);
  }
  return map;
});

const folderedBookmarkIds = computed(() => {
  const set = new Set<number>();
  for (const folder of currentFolders.value) {
    for (const id of folder.bookmarkIds) {
      if (bookmarkById.value.has(id)) set.add(id);
    }
  }
  return set;
});

const visibleOuterBookmarks = computed(() =>
  props.bookmarks.filter((bm) => !folderedBookmarkIds.value.has(bm.id))
);

function getFolderBookmarks(folder: BookmarkFolder): Bookmark[] {
  const out: Bookmark[] = [];
  for (const id of folder.bookmarkIds) {
    const bm = bookmarkById.value.get(id);
    if (bm) out.push(bm);
  }
  return out;
}

const activeFolder = computed(() =>
  activeFolderId.value ? currentFolders.value.find((f) => f.id === activeFolderId.value) || null : null
);

function updateScopeFolders(updater: (list: BookmarkFolder[]) => BookmarkFolder[]) {
  if (!props.scopeKey || props.scopeKey === 'search') return;
  const next = updater([...(allFolders.value[props.scopeKey] || [])]);
  allFolders.value = { ...allFolders.value, [props.scopeKey]: next };
  persistFolders();
}

function createEmptyFolder() {
  if (!props.scopeKey || props.scopeKey === 'search') return;
  const id = `bmf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const idx = currentFolders.value.length + 1;
  updateScopeFolders((list) => [...list, { id, name: `文件夹 ${idx}`, bookmarkIds: [] }]);
  activeFolderId.value = id;
  pickingForFolder.value = true;
}

function createFolderWithBookmark(bm: Bookmark) {
  if (!props.scopeKey || props.scopeKey === 'search') return;
  const id = `bmf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const idx = currentFolders.value.length + 1;
  updateScopeFolders((list) => [
    ...list.map((f) => ({ ...f, bookmarkIds: f.bookmarkIds.filter((bid) => bid !== bm.id) })),
    { id, name: `文件夹 ${idx}`, bookmarkIds: [bm.id] },
  ]);
  activeFolderId.value = id;
  pickingForFolder.value = false;
}

function moveBookmarkToFolder(bmId: number, folderId: string) {
  updateScopeFolders((list) =>
    list.map((f) => {
      const cleaned = f.bookmarkIds.filter((id) => id !== bmId);
      if (f.id === folderId) {
        return { ...f, bookmarkIds: [...cleaned, bmId] };
      }
      return { ...f, bookmarkIds: cleaned };
    })
  );
}

function removeBookmarkFromFolder(bmId: number, folderId: string) {
  updateScopeFolders((list) =>
    list.map((f) => (f.id === folderId ? { ...f, bookmarkIds: f.bookmarkIds.filter((id) => id !== bmId) } : f))
  );
}

function renameFolder(folderId: string, name: string) {
  const clean = name.trim() || '文件夹';
  updateScopeFolders((list) => list.map((f) => (f.id === folderId ? { ...f, name: clean } : f)));
}

function dissolveFolder(folderId: string) {
  updateScopeFolders((list) => list.filter((f) => f.id !== folderId));
  if (activeFolderId.value === folderId) {
    activeFolderId.value = null;
    pickingForFolder.value = false;
  }
}

watch(
  () => props.scopeKey,
  () => {
    activeFolderId.value = null;
    pickingForFolder.value = false;
  }
);

defineExpose({ createEmptyFolder });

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

// Bookmark right-click / long-press context menu
const {
  isOpen: menuOpen,
  x: menuX,
  y: menuY,
  data: menuBookmark,
  openAt: openMenuAt,
  close: closeMenu,
} = useContextMenu<Bookmark>({
  width: 176,
  height: () => (props.isLoggedIn ? 240 : 168),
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

function handleAction(action: 'current' | 'copy' | 'edit' | 'delete' | 'new-folder' | 'remove-from-folder') {
  const target = menuBookmark.value;
  closeMenu();
  if (!target) return;
  if (action === 'current') openUrl(target, false);
  else if (action === 'copy') emit('copy', target);
  else if (action === 'edit') emit('edit', target);
  else if (action === 'delete') emit('delete', target);
  else if (action === 'new-folder') createFolderWithBookmark(target);
  else if (action === 'remove-from-folder' && activeFolderId.value) {
    removeBookmarkFromFolder(target.id, activeFolderId.value);
  }
}

function handleMoveToExistingFolder(folderId: string) {
  const target = menuBookmark.value;
  closeMenu();
  if (!target) return;
  moveBookmarkToFolder(target.id, folderId);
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
      const offset = currentFolders.value.length;
      const oldIdx = evt.oldIndex - offset;
      const newIdx = evt.newIndex - offset;
      if (oldIdx < 0 || newIdx < 0) return;
      const outer = [...visibleOuterBookmarks.value];
      const [moved] = outer.splice(oldIdx, 1);
      if (!moved) return;
      outer.splice(newIdx, 0, moved);
      const foldered = props.bookmarks.filter((b) => folderedBookmarkIds.value.has(b.id));
      emit('reorder', [...foldered, ...outer]);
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
  <div
    v-if="bookmarks.length === 0 && currentFolders.length === 0 && !showAddTile"
    class="py-14 flex flex-col items-center justify-center text-center"
  >
    <FolderOpen class="size-8 mb-2 stroke-[1.5]" :class="isLight ? 'text-zinc-600/75' : 'text-white/55'" />
    <p class="text-xs m-0" :class="isLight ? 'text-zinc-700' : 'text-white/70'">当前分组暂无书签</p>
  </div>

  <!-- Full-Width Unified iOS Squircle Icon Grid (Folders + Bookmarks) -->
  <div
    v-else
    ref="gridRef"
    class="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 xl:grid-cols-11 2xl:grid-cols-12 gap-x-2.5 gap-y-4 sm:gap-x-4 sm:gap-y-6"
    @pointerenter="ensureSortable"
    @touchstart.passive="ensureSortable"
  >
    <!-- iOS 2x2 Mini-Icon Bookmark Folders -->
    <button
      v-for="folder in currentFolders"
      :key="folder.id"
      type="button"
      class="group flex flex-col items-center gap-1.5 sm:gap-2 select-none cursor-pointer bg-transparent border-0 p-0 outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-2xl"
      :title="`${folder.name} (${getFolderBookmarks(folder).length})`"
      @click="activeFolderId = folder.id; pickingForFolder = false"
    >
      <div
        class="size-[3.5rem] sm:size-[3.75rem] rounded-[16px] backdrop-blur-xl border p-1.5 grid grid-cols-2 grid-rows-2 gap-1 transition-all duration-200 ease-out group-hover:-translate-y-1 group-hover:scale-[1.03] group-active:scale-95 shadow-[0_8px_20px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.32)]"
        :class="
          isLight
            ? 'bg-white/45 border-black/[0.08]'
            : 'bg-white/[0.2] border-white/[0.25]'
        "
      >
        <div
          v-for="mini in getFolderBookmarks(folder).slice(0, 4)"
          :key="mini.id"
          class="w-full h-full rounded-[5px] overflow-hidden flex items-center justify-center"
        >
          <BookmarkSquircleIcon :bookmark="mini" size="sm" class="!size-full !rounded-[5px] !shadow-none" />
        </div>
        <div
          v-if="getFolderBookmarks(folder).length === 0"
          class="col-span-2 row-span-2 flex items-center justify-center opacity-60"
        >
          <FolderOpen class="size-5 text-white" />
        </div>
      </div>

      <span
        class="w-full max-w-[4.5rem] sm:max-w-[5.25rem] text-center text-[11px] sm:text-xs font-medium truncate leading-tight text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.88),0_0_8px_rgba(0,0,0,0.45)]"
      >
        {{ folder.name }}
      </span>
    </button>

    <!-- Ungrouped Bookmarks -->
    <button
      v-for="bm in visibleOuterBookmarks"
      :key="bm.id"
      type="button"
      class="bm-draggable-item group flex flex-col items-center gap-1.5 sm:gap-2 select-none cursor-pointer bg-transparent border-0 p-0 outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-2xl [contain:layout_style]"
      :title="bm.description ? `${bm.title} — ${bm.description}` : `${bm.title} (${formatHost(bm.url)})`"
      @click="openUrl(bm, true)"
      @auxclick.middle.prevent="openUrl(bm, true)"
      @contextmenu="openMenu($event, bm)"
      @touchstart.passive="onBmTouchStart($event, bm)"
      @touchmove.passive="onBmTouchMove"
      @touchend="clearBmLongPress"
      @touchcancel="clearBmLongPress"
    >
      <BookmarkSquircleIcon :bookmark="bm" />

      <span
        class="w-full max-w-[4.5rem] sm:max-w-[5.25rem] text-center text-[11px] sm:text-xs font-medium truncate leading-tight text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.88),0_0_8px_rgba(0,0,0,0.45)]"
      >
        {{ bm.title }}
      </span>
    </button>

    <!-- Admin Quick Add Tile -->
    <button
      v-if="isLoggedIn && showAddTile"
      type="button"
      class="group flex flex-col items-center gap-1.5 sm:gap-2 select-none cursor-pointer bg-transparent border-0 p-0 outline-none"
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

  <!-- iOS Frosted Glass Folder Popover Modal -->
  <Teleport to="body">
    <div
      v-if="activeFolder"
      role="dialog"
      aria-modal="true"
      class="fixed inset-0 z-50 bg-black/45 backdrop-blur-md flex items-center justify-center p-4"
      @click="activeFolderId = null; pickingForFolder = false"
    >
      <div
        class="w-full max-w-[26rem] rounded-[28px] border border-white/25 bg-slate-900/65 backdrop-blur-2xl p-5 shadow-2xl text-white space-y-4"
        @click.stop
      >
        <div class="flex items-center justify-between gap-2">
          <input
            :value="activeFolder.name"
            type="text"
            maxlength="20"
            class="flex-1 min-w-0 bg-transparent border-0 border-b border-transparent focus:border-white/40 outline-none text-base font-semibold text-white px-1 py-0.5"
            @change="renameFolder(activeFolder.id, ($event.target as HTMLInputElement).value)"
          />
          <button
            type="button"
            class="size-7 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer border-0 text-white shrink-0"
            aria-label="关闭文件夹"
            @click="activeFolderId = null; pickingForFolder = false"
          >
            <X class="size-3.5" />
          </button>
        </div>

        <!-- Bookmarks inside folder -->
        <div v-if="!pickingForFolder" class="space-y-4">
          <div
            v-if="getFolderBookmarks(activeFolder).length > 0"
            class="grid grid-cols-4 gap-x-3 gap-y-4 max-h-[20rem] overflow-y-auto scrollbar-none py-1"
          >
            <div
              v-for="bm in getFolderBookmarks(activeFolder)"
              :key="bm.id"
              class="relative group flex flex-col items-center gap-1.5"
            >
              <button
                type="button"
                class="flex flex-col items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer outline-none"
                @click="openUrl(bm, true)"
                @contextmenu="openMenu($event, bm)"
              >
                <BookmarkSquircleIcon :bookmark="bm" />
                <span class="w-full max-w-[4.5rem] text-center text-[11px] font-medium truncate text-white/95">
                  {{ bm.title }}
                </span>
              </button>
              <button
                type="button"
                class="opacity-0 group-hover:opacity-100 transition-opacity absolute -top-1.5 -right-0.5 size-5 rounded-full bg-black/70 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer border border-white/20"
                title="移出文件夹"
                @click.stop="removeBookmarkFromFolder(bm.id, activeFolder.id)"
              >
                <X class="size-3" />
              </button>
            </div>
          </div>
          <div v-else class="py-8 text-center text-xs text-white/65">
            文件夹为空，点击下方「添加书签」移入常用网址
          </div>

          <div class="flex items-center justify-between gap-2 pt-2 border-t border-white/15 text-xs">
            <button
              type="button"
              class="px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white font-medium inline-flex items-center gap-1 cursor-pointer border-0"
              @click="pickingForFolder = true"
            >
              <Plus class="size-3.5" />
              <span>添加书签</span>
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded-full bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 font-medium cursor-pointer border-0"
              @click="dissolveFolder(activeFolder.id)"
            >
              解散文件夹
            </button>
          </div>
        </div>

        <!-- Pick ungrouped bookmarks to add into folder -->
        <div v-else class="space-y-3">
          <div class="text-xs text-white/75">选择当前分类下的书签移入「{{ activeFolder.name }}」</div>
          <div
            v-if="visibleOuterBookmarks.length > 0"
            class="grid grid-cols-4 gap-x-3 gap-y-4 max-h-[18rem] overflow-y-auto scrollbar-none py-1"
          >
            <button
              v-for="bm in visibleOuterBookmarks"
              :key="bm.id"
              type="button"
              class="group flex flex-col items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer outline-none"
              @click="moveBookmarkToFolder(bm.id, activeFolder.id)"
            >
              <BookmarkSquircleIcon :bookmark="bm" />
              <span class="w-full max-w-[4.5rem] text-center text-[11px] font-medium truncate text-white/95">
                {{ bm.title }}
              </span>
            </button>
          </div>
          <div v-else class="py-6 text-center text-xs text-white/60">当前分类暂无可移入的书签</div>
          <div class="flex justify-end pt-2 border-t border-white/15">
            <button
              type="button"
              class="px-3.5 py-1.5 rounded-full bg-white text-zinc-900 text-xs font-semibold cursor-pointer border-0"
              @click="pickingForFolder = false"
            >
              完成
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Right-Click / Mobile Long-Press Context Menu -->
  <Teleport to="body">
    <Transition name="zen-menu-pop">
      <div
        v-if="menuOpen && menuBookmark"
        class="zen-os-menu fixed z-50 w-48 rounded-xl border p-1.5 text-popover-foreground select-none"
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

        <!-- Folder Grouping Actions -->
        <template v-if="scopeKey && scopeKey !== 'search'">
          <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />
          <button
            v-if="activeFolderId"
            type="button"
            class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
            @click="handleAction('remove-from-folder')"
          >
            <FolderOutput class="size-3.5 text-muted-foreground" />
            <span>移出文件夹</span>
          </button>
          <template v-else>
            <button
              type="button"
              class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
              @click="handleAction('new-folder')"
            >
              <FolderPlus class="size-3.5 text-muted-foreground" />
              <span>移入新建文件夹</span>
            </button>
            <button
              v-for="folder in currentFolders"
              :key="folder.id"
              type="button"
              class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
              @click="handleMoveToExistingFolder(folder.id)"
            >
              <FolderOpen class="size-3.5 text-muted-foreground shrink-0" />
              <span class="truncate">移入「{{ folder.name }}」</span>
            </button>
          </template>
        </template>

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
