<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch, nextTick } from 'vue';
import type Sortable from 'sortablejs';
import BookmarkCard, { type Bookmark, type BookmarkDensity } from './BookmarkCard.vue';
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '@/components/ui/context-menu';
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

async function initSort() {
  const seq = ++sortInitSeq;
  if (sortable) {
    sortable.destroy();
    sortable = null;
  }
  if (!gridRef.value || !props.isLoggedIn) return;
  const { default: SortableLib } = await import('sortablejs');
  if (seq !== sortInitSeq || !gridRef.value || !props.isLoggedIn) return;
  sortable = SortableLib.create(gridRef.value, {
    animation: 200,
    ghostClass: 'sortable-ghost',
    dragClass: 'sortable-drag',
    chosenClass: 'sortable-chosen',
    delay: 100,
    delayOnTouchOnly: true,
    touchStartThreshold: 5,
    onStart: () => {
      isDragging = true;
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

onMounted(() => {
  nextTick(initSort);
});

onUnmounted(() => {
  sortInitSeq++;
  sortable?.destroy();
  sortable = null;
});

watch(() => props.isLoggedIn, () => nextTick(initSort));
</script>

<template>
  <div
    ref="gridRef"
    :class="
      density === 'list'
        ? 'grid grid-cols-1 md:grid-cols-2 gap-1.5 sm:gap-2'
        : density === 'compact'
          ? 'grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2 sm:gap-3'
          : 'grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(205px,1fr))] gap-x-3 gap-y-3 sm:gap-x-7 sm:gap-y-5'
    "
  >
    <template v-if="isLoggedIn">
      <ContextMenu v-for="bm in bookmarks" :key="bm.id">
        <ContextMenuTrigger as-child>
          <BookmarkCard
            :bookmark="bm"
            :density="density"
            @click="open(bm)"
            @open-current="openInCurrent(bm)"
          />
        </ContextMenuTrigger>

        <ContextMenuContent class="w-36">
          <ContextMenuItem class="gap-2 text-xs" @click="emit('copy', bm)">
            <Copy class="h-3.5 w-3.5 text-muted-foreground" />
            <span>复制链接</span>
          </ContextMenuItem>
          <ContextMenuItem class="gap-2 text-xs" @click="emit('edit', bm)">
            <Pencil class="h-3.5 w-3.5 text-muted-foreground" />
            <span>编辑书签</span>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            class="gap-2 text-xs text-destructive focus:text-destructive focus:bg-destructive/10"
            @click="emit('delete', bm)"
          >
            <Trash2 class="h-3.5 w-3.5 text-destructive" />
            <span>删除书签</span>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </template>
    <template v-else>
      <BookmarkCard
        v-for="bm in bookmarks"
        :key="bm.id"
        :bookmark="bm"
        :density="density"
        @click="open(bm)"
        @open-current="openInCurrent(bm)"
      />
    </template>
  </div>
</template>
