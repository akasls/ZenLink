<script setup lang="ts">
import { ref, computed, onUnmounted, watch } from 'vue';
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
import { toast } from '@/components/ui/sonner';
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

type GridEntry =
  | { key: string; kind: 'folder'; folder: BookmarkFolder }
  | { key: string; kind: 'bookmark'; bm: Bookmark };

const AUTH_FOLDERS_KEY = 'zl_bm_folders_v1';
const GUEST_FOLDERS_KEY = 'zl_bm_folders_guest_v1';
const AUTH_ORDER_KEY = 'zl_bm_order_v1';
const GUEST_ORDER_KEY = 'zl_bm_order_guest_v1';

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
const canUseFolders = computed(() => Boolean(props.scopeKey && props.scopeKey !== 'search'));

// ===== Local Persistent iOS Bookmark Folders & Unified Grid Order =====
function loadJsonRecord<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function foldersStorageKey() {
  return props.isLoggedIn ? AUTH_FOLDERS_KEY : GUEST_FOLDERS_KEY;
}
function orderStorageKey() {
  return props.isLoggedIn ? AUTH_ORDER_KEY : GUEST_ORDER_KEY;
}

const allFolders = ref<Record<string, BookmarkFolder[]>>(loadJsonRecord<BookmarkFolder[]>(foldersStorageKey()));
const allOrders = ref<Record<string, string[]>>(loadJsonRecord<string[]>(orderStorageKey()));
watch(
  () => props.isLoggedIn,
  () => {
    allFolders.value = loadJsonRecord<BookmarkFolder[]>(foldersStorageKey());
    allOrders.value = loadJsonRecord<string[]>(orderStorageKey());
    activeFolderId.value = null;
  }
);
const activeFolderId = ref<string | null>(null);
const draggingOutBmId = ref<number | null>(null);
const dragOutOverBackdrop = ref(false);

function onFolderItemDragStart(e: DragEvent, bm: Bookmark) {
  draggingOutBmId.value = bm.id;
  dragOutOverBackdrop.value = false;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(bm.id));
  }
}

function onFolderItemDragEnd() {
  draggingOutBmId.value = null;
  dragOutOverBackdrop.value = false;
}

function onFolderBackdropDragOver(e: DragEvent) {
  if (draggingOutBmId.value === null) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  dragOutOverBackdrop.value = true;
}

function onFolderBackdropDrop(e: DragEvent) {
  if (draggingOutBmId.value === null || !activeFolderId.value) return;
  e.preventDefault();
  const bmId = draggingOutBmId.value;
  const folderId = activeFolderId.value;
  draggingOutBmId.value = null;
  dragOutOverBackdrop.value = false;
  removeBookmarkFromFolder(bmId, folderId);
  toast.success('已移出文件夹');
}

function persistFolders() {
  try {
    localStorage.setItem(foldersStorageKey(), JSON.stringify(allFolders.value));
  } catch {}
}

function persistOrders() {
  try {
    localStorage.setItem(orderStorageKey(), JSON.stringify(allOrders.value));
  } catch {}
}

const currentFolders = computed<BookmarkFolder[]>(() => {
  if (!canUseFolders.value || !props.scopeKey) return [];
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

// Unified ordered list of Folders + Ungrouped Bookmarks (folders can be positioned anywhere!)
const orderedEntries = computed<GridEntry[]>(() => {
  const entryMap = new Map<string, GridEntry>();
  for (const folder of currentFolders.value) {
    const key = `f:${folder.id}`;
    entryMap.set(key, { key, kind: 'folder', folder });
  }
  for (const bm of visibleOuterBookmarks.value) {
    const key = `b:${bm.id}`;
    entryMap.set(key, { key, kind: 'bookmark', bm });
  }

  const savedOrder = canUseFolders.value && props.scopeKey ? allOrders.value[props.scopeKey] || [] : [];
  const result: GridEntry[] = [];
  const used = new Set<string>();

  for (const key of savedOrder) {
    const item = entryMap.get(key);
    if (item && !used.has(key)) {
      result.push(item);
      used.add(key);
    }
  }
  // Append any new bookmarks / folders not yet in savedOrder in their natural order
  for (const bm of visibleOuterBookmarks.value) {
    const key = `b:${bm.id}`;
    if (!used.has(key) && entryMap.has(key)) {
      result.push(entryMap.get(key)!);
      used.add(key);
    }
  }
  for (const folder of currentFolders.value) {
    const key = `f:${folder.id}`;
    if (!used.has(key) && entryMap.has(key)) {
      result.push(entryMap.get(key)!);
      used.add(key);
    }
  }
  return result;
});

function saveCurrentOrder(keys: string[]) {
  if (!canUseFolders.value || !props.scopeKey) return;
  allOrders.value = { ...allOrders.value, [props.scopeKey]: keys };
  persistOrders();
}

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
  if (!canUseFolders.value || !props.scopeKey) return;
  const next = updater([...(allFolders.value[props.scopeKey] || [])]);
  allFolders.value = { ...allFolders.value, [props.scopeKey]: next };
  persistFolders();
}

function createEmptyFolder() {
  if (!canUseFolders.value) return;
  const id = `bmf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const keys = orderedEntries.value.map((e) => e.key);
  updateScopeFolders((list) => [...list, { id, name: '文件夹', bookmarkIds: [] }]);
  saveCurrentOrder([...keys, `f:${id}`]);
  activeFolderId.value = id;
}

function createFolderAtTarget(targetBmId: number, srcBmId: number, openModal = false) {
  if (!canUseFolders.value) return;
  const uniqueIds = Array.from(new Set([targetBmId, srcBmId]));
  const idSet = new Set(uniqueIds);
  const id = `bmf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const prevKeys = orderedEntries.value.map((e) => e.key);
  const nextKeys: string[] = [];
  for (const k of prevKeys) {
    if (k === `b:${srcBmId}` && srcBmId !== targetBmId) continue;
    if (k === `b:${targetBmId}`) {
      nextKeys.push(`f:${id}`);
    } else {
      nextKeys.push(k);
    }
  }
  if (!nextKeys.includes(`f:${id}`)) nextKeys.push(`f:${id}`);

  updateScopeFolders((list) => [
    ...list.map((f) => ({ ...f, bookmarkIds: f.bookmarkIds.filter((bid) => !idSet.has(bid)) })),
    { id, name: '文件夹', bookmarkIds: uniqueIds },
  ]);
  saveCurrentOrder(nextKeys);
  if (openModal) {
    activeFolderId.value = id;
  }
  toast.success('已合并为文件夹');
}

function moveBookmarkToFolder(bmId: number, folderId: string) {
  const targetFolder = currentFolders.value.find((f) => f.id === folderId);
  const nextKeys = orderedEntries.value.map((e) => e.key).filter((k) => k !== `b:${bmId}`);
  updateScopeFolders((list) =>
    list.map((f) => {
      const cleaned = f.bookmarkIds.filter((id) => id !== bmId);
      if (f.id === folderId) {
        return { ...f, bookmarkIds: [...cleaned, bmId] };
      }
      return { ...f, bookmarkIds: cleaned };
    })
  );
  saveCurrentOrder(nextKeys);
  if (targetFolder) {
    toast.success(`已移入「${targetFolder.name}」`);
  }
}

function removeBookmarkFromFolder(bmId: number, folderId: string) {
  const folder = currentFolders.value.find((f) => f.id === folderId);
  if (!folder) return;
  const remaining = folder.bookmarkIds.filter((id) => id !== bmId);
  const prevKeys = orderedEntries.value.map((e) => e.key);
  const folderIdx = prevKeys.indexOf(`f:${folderId}`);

  if (remaining.length === 0) {
    // Auto-dissolve empty folder cleanly like iOS, placing the removed bookmark at the folder's slot
    const nextKeys = [...prevKeys];
    if (folderIdx >= 0) nextKeys.splice(folderIdx, 1, `b:${bmId}`);
    else nextKeys.push(`b:${bmId}`);
    updateScopeFolders((list) => list.filter((f) => f.id !== folderId));
    saveCurrentOrder(nextKeys);
    if (activeFolderId.value === folderId) activeFolderId.value = null;
  } else {
    const nextKeys = [...prevKeys];
    if (folderIdx >= 0) nextKeys.splice(folderIdx + 1, 0, `b:${bmId}`);
    else nextKeys.push(`b:${bmId}`);
    updateScopeFolders((list) =>
      list.map((f) => (f.id === folderId ? { ...f, bookmarkIds: remaining } : f))
    );
    saveCurrentOrder(nextKeys);
  }
}

function renameFolder(folderId: string, name: string) {
  const clean = name.trim() || '文件夹';
  updateScopeFolders((list) => list.map((f) => (f.id === folderId ? { ...f, name: clean } : f)));
}

function dissolveFolder(folderId: string) {
  const folder = currentFolders.value.find((f) => f.id === folderId);
  if (!folder) return;
  const restoredKeys = folder.bookmarkIds
    .filter((id) => bookmarkById.value.has(id))
    .map((id) => `b:${id}`);
  const prevKeys = orderedEntries.value.map((e) => e.key);
  const idx = prevKeys.indexOf(`f:${folderId}`);
  const nextKeys = [...prevKeys];
  if (idx >= 0) nextKeys.splice(idx, 1, ...restoredKeys);
  else nextKeys.push(...restoredKeys);

  updateScopeFolders((list) => list.filter((f) => f.id !== folderId));
  saveCurrentOrder(nextKeys);
  if (activeFolderId.value === folderId) activeFolderId.value = null;
  toast.success('已解散文件夹');
}

function deleteFolder(folderId: string) {
  const folder = currentFolders.value.find((f) => f.id === folderId);
  if (!folder) return;
  const contained = getFolderBookmarks(folder);
  const prevKeys = orderedEntries.value.map((e) => e.key).filter((k) => k !== `f:${folderId}`);
  updateScopeFolders((list) => list.filter((f) => f.id !== folderId));
  saveCurrentOrder(prevKeys);
  if (activeFolderId.value === folderId) activeFolderId.value = null;
  if (props.isLoggedIn && contained.length > 0) {
    for (const bm of contained) {
      emit('delete', bm);
    }
  } else {
    toast.success('已删除文件夹');
  }
}

watch(
  () => props.scopeKey,
  () => {
    activeFolderId.value = null;
  }
);

defineExpose({ createEmptyFolder });

// ===== Unified Drag-to-Reorder (Folders & Bookmarks) + Center Drag-to-Merge =====
const draggingKey = ref<string | null>(null);
const dropTargetKey = ref<string | null>(null);
const dropZone = ref<'before' | 'after' | 'merge' | null>(null);
let isDragging = false;
let suppressNextClick = false;

function onEntryDragStart(e: DragEvent, entry: GridEntry) {
  isDragging = true;
  draggingKey.value = entry.key;
  closeMenu();
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', entry.key);
  }
}

function computeDropZone(e: DragEvent): 'before' | 'after' | 'merge' {
  const el = e.currentTarget as HTMLElement | null;
  if (!el) return 'after';
  const rect = el.getBoundingClientRect();
  const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
  const draggingIsBookmark = draggingKey.value?.startsWith('b:') ?? false;
  if (canUseFolders.value && draggingIsBookmark && relX >= 0.22 && relX <= 0.78) {
    return 'merge';
  }
  return relX < 0.5 ? 'before' : 'after';
}

function onEntryDragOver(e: DragEvent, targetEntry: GridEntry) {
  if (!draggingKey.value || draggingKey.value === targetEntry.key) return;
  if (!canUseFolders.value && !props.isLoggedIn) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  dropTargetKey.value = targetEntry.key;
  dropZone.value = computeDropZone(e);
}

function onEntryDragLeave(targetEntry: GridEntry) {
  if (dropTargetKey.value === targetEntry.key) {
    dropTargetKey.value = null;
    dropZone.value = null;
  }
}

function onEntryDrop(e: DragEvent, targetEntry: GridEntry) {
  e.preventDefault();
  const srcKey = draggingKey.value;
  const zone = computeDropZone(e);
  clearDragState();
  if (!srcKey || srcKey === targetEntry.key) return;

  // 1. Center drop of a bookmark onto another bookmark or folder -> MERGE
  if (zone === 'merge' && srcKey.startsWith('b:') && canUseFolders.value) {
    const srcBmId = Number(srcKey.slice(2));
    if (targetEntry.kind === 'folder') {
      moveBookmarkToFolder(srcBmId, targetEntry.folder.id);
    } else {
      createFolderAtTarget(targetEntry.bm.id, srcBmId, false);
    }
    return;
  }

  // 2. Edge drop (or dragging a folder) -> REORDER anywhere in the unified grid
  const keys = orderedEntries.value.map((item) => item.key);
  const fromIdx = keys.indexOf(srcKey);
  if (fromIdx < 0) return;
  keys.splice(fromIdx, 1);
  const toIdx = keys.indexOf(targetEntry.key);
  if (toIdx < 0) return;
  const insertAt = zone === 'after' ? toIdx + 1 : toIdx;
  keys.splice(insertAt, 0, srcKey);
  saveCurrentOrder(keys);

  // Also sync backend bookmark order when logged in
  if (props.isLoggedIn) {
    const outerOrdered: Bookmark[] = [];
    for (const k of keys) {
      if (k.startsWith('b:')) {
        const bm = bookmarkById.value.get(Number(k.slice(2)));
        if (bm) outerOrdered.push(bm);
      }
    }
    const foldered = props.bookmarks.filter((b) => folderedBookmarkIds.value.has(b.id));
    emit('reorder', [...foldered, ...outerOrdered]);
  }
}

function clearDragState() {
  draggingKey.value = null;
  dropTargetKey.value = null;
  dropZone.value = null;
  setTimeout(() => {
    isDragging = false;
  }, 120);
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

function openUrl(bm: Bookmark, newTab = true) {
  if (isDragging || suppressNextClick || !isSafeProtocol(bm.url)) {
    suppressNextClick = false;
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
    suppressNextClick = true;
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
  else if (action === 'new-folder') createFolderAtTarget(target.id, target.id, true);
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

const {
  isOpen: folderMenuOpen,
  x: folderMenuX,
  y: folderMenuY,
  data: menuFolder,
  openAt: openFolderMenuAt,
  close: closeFolderMenu,
} = useContextMenu<BookmarkFolder>({
  width: 164,
  height: 120,
});

function openFolderMenu(e: MouseEvent, folder: BookmarkFolder) {
  e.preventDefault();
  e.stopPropagation();
  openFolderMenuAt(e.clientX, e.clientY, folder);
}

const folderLongPress = useLongPress<BookmarkFolder>({
  delay: 480,
  moveThreshold: 8,
  onLongPress: (x, y, folder) => {
    suppressNextClick = true;
    openFolderMenuAt(x, y, folder);
  },
});

function handleFolderMenuAction(action: 'open' | 'dissolve' | 'delete') {
  const target = menuFolder.value;
  closeFolderMenu();
  if (!target) return;
  if (action === 'open') activeFolderId.value = target.id;
  else if (action === 'dissolve') dissolveFolder(target.id);
  else deleteFolder(target.id);
}

function onBookmarkFolderKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && activeFolderId.value) {
    e.stopPropagation();
    activeFolderId.value = null;
  }
}

watch(activeFolderId, (id) => {
  if (typeof window === 'undefined') return;
  if (id) window.addEventListener('keydown', onBookmarkFolderKeydown);
  else window.removeEventListener('keydown', onBookmarkFolderKeydown);
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onBookmarkFolderKeydown);
  }
  clearBmLongPress();
  folderLongPress.cancel();
  closeMenu();
  closeFolderMenu();
});
</script>

<template>
  <div
    v-if="orderedEntries.length === 0 && !showAddTile"
    class="py-14 flex flex-col items-center justify-center text-center"
  >
    <FolderOpen class="size-8 mb-2 stroke-[1.5]" :class="isLight ? 'text-zinc-600/75' : 'text-white/55'" />
    <p class="text-xs m-0" :class="isLight ? 'text-zinc-700' : 'text-white/70'">当前分组暂无书签</p>
  </div>

  <!-- Full-Width Flush-Left Unified iOS Grid (Folders & Bookmarks freely reorderable & drag-mergeable!) -->
  <div
    v-else
    class="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] 2xl:grid-cols-[repeat(auto-fill,minmax(6.25rem,1fr))] justify-items-center gap-x-2.5 gap-y-4 sm:gap-x-4 sm:gap-y-6"
  >
    <div
      v-for="entry in orderedEntries"
      :key="entry.key"
      :draggable="canUseFolders || isLoggedIn"
      class="relative w-[4rem] sm:w-[4.5rem] 2xl:w-[5rem] rounded-2xl transition-all"
      :class="[
        draggingKey === entry.key ? 'opacity-40 scale-95' : '',
        dropTargetKey === entry.key && dropZone === 'merge' ? 'zen-drag-merge-ring bg-white/15 p-0.5' : '',
      ]"
      @dragstart="onEntryDragStart($event, entry)"
      @dragover="onEntryDragOver($event, entry)"
      @dragleave="onEntryDragLeave(entry)"
      @drop="onEntryDrop($event, entry)"
      @dragend="clearDragState"
    >
      <!-- Edge Reorder Drop Indicator -->
      <span
        v-if="dropTargetKey === entry.key && dropZone === 'before'"
        class="pointer-events-none absolute -left-2 top-1 bottom-5 w-1 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
      />
      <span
        v-if="dropTargetKey === entry.key && dropZone === 'after'"
        class="pointer-events-none absolute -right-2 top-1 bottom-5 w-1 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
      />

      <!-- A. iOS 2x2 Folder Tile (Clicking opens folder; right-click dissolves or deletes) -->
      <button
        v-if="entry.kind === 'folder'"
        type="button"
        class="w-full group flex flex-col items-center gap-1.5 sm:gap-2 select-none cursor-pointer bg-transparent border-0 p-0 outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-2xl"
        :title="`${entry.folder.name} (${getFolderBookmarks(entry.folder).length})`"
        @click="!isDragging && (activeFolderId = entry.folder.id)"
        @contextmenu="openFolderMenu($event, entry.folder)"
        @touchstart.passive="folderLongPress.onTouchStart($event, entry.folder)"
        @touchmove.passive="folderLongPress.onTouchMove"
        @touchend="folderLongPress.cancel"
        @touchcancel="folderLongPress.cancel"
      >
        <div
          class="zen-bookmark-tile size-[3.5rem] sm:size-[3.75rem] 2xl:size-[4.25rem] rounded-[16px] backdrop-blur-xl border p-1.5 grid grid-cols-2 grid-rows-2 gap-1 transition-all duration-200 ease-out group-hover:-translate-y-1 group-hover:scale-[1.03] group-active:scale-95 shadow-[0_8px_20px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.32)]"
          :class="isLight ? 'bg-white/45 border-black/[0.08]' : 'bg-white/[0.22] border-white/[0.28]'"
        >
          <div
            v-for="mini in getFolderBookmarks(entry.folder).slice(0, 4)"
            :key="mini.id"
            class="w-full h-full rounded-[5px] overflow-hidden flex items-center justify-center"
          >
            <BookmarkSquircleIcon :bookmark="mini" size="sm" class="!size-full !rounded-[5px] !shadow-none" />
          </div>
          <div
            v-if="getFolderBookmarks(entry.folder).length === 0"
            class="col-span-2 row-span-2 flex items-center justify-center opacity-60"
          >
            <FolderOpen class="size-5 text-white" />
          </div>
        </div>
        <span
          class="max-w-full text-center text-[11px] sm:text-xs font-medium truncate leading-tight"
          :class="
            isLight
              ? 'px-2 py-0.5 rounded-full bg-white/75 backdrop-blur-sm text-zinc-900 shadow-xs'
              : 'w-full text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.88),0_0_8px_rgba(0,0,0,0.45)]'
          "
        >
          {{ entry.folder.name }}
        </span>
      </button>

      <!-- B. Bookmark Tile -->
      <button
        v-else
        type="button"
        class="bm-draggable-item w-full group flex flex-col items-center gap-1.5 sm:gap-2 select-none cursor-pointer bg-transparent border-0 p-0 outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-2xl [contain:layout_style]"
        :title="entry.bm.description ? `${entry.bm.title} — ${entry.bm.description}` : `${entry.bm.title} (${formatHost(entry.bm.url)})`"
        @click="openUrl(entry.bm, true)"
        @auxclick.middle.prevent="openUrl(entry.bm, true)"
        @contextmenu="openMenu($event, entry.bm)"
        @touchstart.passive="onBmTouchStart($event, entry.bm)"
        @touchmove.passive="onBmTouchMove"
        @touchend="clearBmLongPress"
        @touchcancel="clearBmLongPress"
      >
        <BookmarkSquircleIcon :bookmark="entry.bm" class="zen-bookmark-tile" />
        <span
          class="max-w-full text-center text-[11px] sm:text-xs font-medium truncate leading-tight"
          :class="
            isLight
              ? 'px-2 py-0.5 rounded-full bg-white/75 backdrop-blur-sm text-zinc-900 shadow-xs'
              : 'w-full text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.88),0_0_8px_rgba(0,0,0,0.45)]'
          "
        >
          {{ entry.bm.title }}
        </span>
      </button>
    </div>

    <!-- Admin Quick Add Tile -->
    <button
      v-if="isLoggedIn && showAddTile"
      type="button"
      class="w-[4rem] sm:w-[4.5rem] 2xl:w-[5rem] group flex flex-col items-center gap-1.5 sm:gap-2 select-none cursor-pointer bg-transparent border-0 p-0 outline-none"
      title="添加书签"
      @click="emit('addBookmark')"
    >
      <div
        class="size-[3.5rem] sm:size-[3.75rem] 2xl:size-[4.25rem] rounded-[16px] backdrop-blur-md border border-dashed flex items-center justify-center transition-all duration-200 group-hover:-translate-y-1"
        :class="
          isLight
            ? 'bg-white/45 border-zinc-500/35 text-zinc-700 group-hover:bg-white/70'
            : 'bg-white/[0.1] border-white/25 text-white/80 group-hover:bg-white/[0.18]'
        "
      >
        <Plus class="size-5" />
      </div>
      <span
        class="text-[11px] sm:text-xs font-medium"
        :class="
          isLight
            ? 'px-2 py-0.5 rounded-full bg-white/75 backdrop-blur-sm text-zinc-900 shadow-xs'
            : 'text-white/95 [text-shadow:0_1px_3px_rgba(0,0,0,0.85),0_0_8px_rgba(0,0,0,0.4)]'
        "
      >
        添加
      </span>
    </button>
  </div>

  <!-- Pure iPadOS / iTab Style Frosted Folder Overlay (Floating Centered Editable Title + Translucent Frosted Box) -->
  <Teleport to="body">
    <Transition name="zen-menu-pop">
      <div
        v-if="activeFolder"
        role="dialog"
        aria-modal="true"
        class="fixed inset-0 z-50 bg-black/35 backdrop-blur-xl flex flex-col items-center justify-center p-5 gap-5 transition-colors"
        :class="dragOutOverBackdrop ? 'bg-black/50' : ''"
        @click="activeFolderId = null"
        @dragover="onFolderBackdropDragOver"
        @drop="onFolderBackdropDrop"
      >
        <!-- Centered Floating Editable Folder Name Above Box -->
        <input
          :value="activeFolder.name"
          type="text"
          maxlength="20"
          placeholder="文件夹"
          class="w-full max-w-[18rem] text-center bg-transparent border-0 border-b border-transparent focus:border-white/50 outline-none text-xl font-medium tracking-wide text-white [text-shadow:0_2px_10px_rgba(0,0,0,0.45)] px-2 py-1 transition-colors"
          @click.stop
          @change="renameFolder(activeFolder.id, ($event.target as HTMLInputElement).value)"
          @keydown.enter="($event.target as HTMLInputElement).blur()"
        />

        <!-- Translucent Frosted Glass Rounded Box -->
        <div
          class="w-full max-w-[38rem] min-h-[13.5rem] max-h-[65vh] overflow-y-auto scrollbar-none rounded-[32px] bg-white/55 dark:bg-zinc-900/75 backdrop-blur-2xl border shadow-[0_24px_60px_rgba(0,0,0,0.32)] px-6 sm:px-8 py-6 transition-all"
          :class="dragOutOverBackdrop ? 'border-white/80 dark:border-white/40 scale-[0.985]' : 'border-white/45 dark:border-white/15'"
          @click.stop
          @dragover.stop="dragOutOverBackdrop = false"
          @drop.stop="onFolderItemDragEnd"
        >
          <div
            v-if="getFolderBookmarks(activeFolder).length > 0"
            class="grid grid-cols-4 sm:grid-cols-6 justify-items-start gap-x-4 gap-y-5"
          >
            <div
              v-for="bm in getFolderBookmarks(activeFolder)"
              :key="bm.id"
              draggable="true"
              class="relative w-[4rem] sm:w-[4.5rem] group flex flex-col items-center gap-1.5 transition-opacity"
              :class="draggingOutBmId === bm.id ? 'opacity-40' : ''"
              @dragstart="onFolderItemDragStart($event, bm)"
              @dragend="onFolderItemDragEnd"
            >
              <button
                type="button"
                class="w-full flex flex-col items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer outline-none"
                @click="openUrl(bm, true)"
                @contextmenu="openMenu($event, bm)"
              >
                <BookmarkSquircleIcon :bookmark="bm" />
                <span class="w-full text-center text-[11px] sm:text-xs font-medium truncate text-zinc-900/90 dark:text-zinc-100">
                  {{ bm.title }}
                </span>
              </button>
              <button
                type="button"
                class="opacity-0 group-hover:opacity-100 transition-opacity absolute -top-1.5 right-0 size-5 rounded-full bg-zinc-900/75 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer border border-white/30"
                title="移出文件夹"
                @click.stop="removeBookmarkFromFolder(bm.id, activeFolder.id)"
              >
                <X class="size-3" />
              </button>
            </div>
          </div>

          <div v-else class="h-36 flex items-center justify-center text-xs text-zinc-700/80 dark:text-zinc-400">
            文件夹为空，可将书签拖拽至此文件夹图标上收纳
          </div>
        </div>

        <div
          class="h-6 flex items-center justify-center text-xs font-medium text-white/90 [text-shadow:0_1px_6px_rgba(0,0,0,0.5)] transition-opacity pointer-events-none"
          :class="draggingOutBmId !== null ? 'opacity-100' : 'opacity-0'"
        >
          {{ dragOutOverBackdrop ? '松手移出文件夹' : '拖到空白处可移出文件夹' }}
        </div>
      </div>
    </Transition>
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
        <template v-if="canUseFolders">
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

  <!-- Bookmark Folder Right-Click Context Menu -->
  <Teleport to="body">
    <Transition name="zen-menu-pop">
      <div
        v-if="folderMenuOpen && menuFolder"
        class="zen-os-menu fixed z-50 w-44 rounded-xl border p-1.5 text-popover-foreground select-none"
        :style="{ left: `${folderMenuX}px`, top: `${folderMenuY}px` }"
        @click.stop
        @contextmenu.prevent
      >
        <div class="px-2 py-1 text-[11px] font-medium text-muted-foreground truncate">
          {{ menuFolder.name }}
        </div>
        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="handleFolderMenuAction('open')"
        >
          <FolderOpen class="size-3.5 text-muted-foreground" />
          <span>打开文件夹</span>
        </button>
        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer text-left"
          @click="handleFolderMenuAction('dissolve')"
        >
          <FolderOutput class="size-3.5 text-muted-foreground" />
          <span>解散文件夹</span>
        </button>
        <div class="my-1 h-px" :style="{ backgroundColor: 'var(--zen-glass-border)' }" />
        <button
          type="button"
          class="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-destructive hover:bg-destructive/15 transition-colors cursor-pointer text-left"
          @click="handleFolderMenuAction('delete')"
        >
          <Trash2 class="size-3.5 text-destructive" />
          <span>删除文件夹</span>
        </button>
      </div>
    </Transition>
  </Teleport>
</template>
