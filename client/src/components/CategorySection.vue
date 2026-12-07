<script setup lang="ts">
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
  }>(),
  {
    density: 'comfortable',
  }
);

const emit = defineEmits<{
  'update:activeSubId': [id: number | null];
  selectSub: [categoryId: number, subId: number];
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
    :class="density === 'compact' || density === 'list' ? 'space-y-3' : 'space-y-4 sm:space-y-5'"
    style="content-visibility: auto; contain-intrinsic-size: auto 220px;"
  >
    <div class="flex items-center gap-2 select-none">
      <CategorySolidIcon :icon="category?.icon" class="size-[1.0625rem] sm:size-[1.125rem] text-[#555555] dark:text-foreground/80" />
      <h2 class="text-sm sm:text-[0.984375rem] font-medium text-[#555555] dark:text-foreground/85 leading-[1.2] tracking-normal m-0">
        {{ category?.name }}
      </h2>
    </div>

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
  </section>
</template>
