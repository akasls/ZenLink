<script setup lang="ts">
import { ChevronDown, ChevronRight } from 'lucide-vue-next';
import CategorySolidIcon from './CategorySolidIcon.vue';
import CategoryCapsule from './CategoryCapsule.vue';
import BookmarkGrid from './BookmarkGrid.vue';
import type { Bookmark, BookmarkDensity } from './BookmarkCard.vue';

interface Category {
  id: number;
  name: string;
  icon: string;
  is_private: number;
  parent_id: number | null;
  sort_order?: number;
}

const props = withDefaults(
  defineProps<{
    category: Category;
    subCategories: Category[];
    activeSubId?: number | null;
    bookmarks: Bookmark[];
    isLoggedIn: boolean;
    density?: BookmarkDensity;
    collapsed?: boolean;
  }>(),
  {
    density: 'comfortable',
    collapsed: false,
  }
);

const emit = defineEmits<{
  'update:activeSubId': [id: number | null];
  selectSub: [categoryId: number, subId: number];
  toggleCollapse: [categoryId: number];
  copy: [bookmark: Bookmark];
  edit: [bookmark: Bookmark];
  delete: [bookmark: Bookmark];
  reorder: [bookmarks: Bookmark[]];
}>();

function onSelectSub(subId: number) {
  emit('update:activeSubId', subId);
  emit('selectSub', props.category.id, subId);
}
</script>

<template>
  <section
    :id="`sec-${category?.id}`"
    class="scroll-mt-6"
    :class="collapsed ? 'space-y-0' : (density === 'compact' || density === 'list' ? 'space-y-3' : 'space-y-4 sm:space-y-5')"
    style="content-visibility: auto; contain-intrinsic-size: auto 220px;"
  >
    <div class="flex items-center justify-between gap-2">
      <button
        type="button"
        class="group/cat flex items-center gap-2 text-left bg-transparent border-0 p-0 cursor-pointer select-none outline-none"
        :title="collapsed ? '点击展开分类' : '点击折叠分类'"
        @click="emit('toggleCollapse', category.id)"
      >
        <CategorySolidIcon :icon="category?.icon" class="size-[17px] sm:size-[18px] text-[#555555] dark:text-foreground/80" />
        <h2 class="text-[14px] sm:text-[15.75px] font-medium text-[#555555] dark:text-foreground/85 group-hover/cat:text-primary transition-colors leading-[1.2] tracking-normal m-0">
          {{ category?.name }}
        </h2>
        <span
          v-if="collapsed"
          class="text-[10.5px] font-mono px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground"
        >
          {{ bookmarks.length }}
        </span>
        <component
          :is="collapsed ? ChevronRight : ChevronDown"
          class="size-3.5 text-muted-foreground/50 group-hover/cat:text-foreground transition-colors"
        />
      </button>
    </div>

    <template v-if="!collapsed">
      <!-- 二级分类圆角胶囊组件 -->
      <CategoryCapsule
        :sub-categories="subCategories"
        :model-value="activeSubId"
        @select="onSelectSub"
      />

      <!-- 书签网格卡片流 -->
      <BookmarkGrid
        v-if="bookmarks.length"
        :bookmarks="bookmarks"
        :is-logged-in="isLoggedIn"
        :density="density"
        @copy="emit('copy', $event)"
        @edit="emit('edit', $event)"
        @delete="emit('delete', $event)"
        @reorder="emit('reorder', $event)"
      />
      <p v-else class="text-xs text-center py-6 text-muted-foreground m-0">暂无书签</p>
    </template>
  </section>
</template>
