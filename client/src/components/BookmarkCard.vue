<script setup lang="ts">
import { ref, watch, computed } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import { getAvatarChar, getAvatarColor } from '@/utils/avatar';

export type BookmarkDensity = 'comfortable' | 'compact' | 'list';

export interface Bookmark {
  id: number;
  title: string;
  description: string;
  url: string;
  backup_url: string | null;
  favicon: string;
  is_private: number;
  status: string;
  category_id: number | null;
  sort_order: number;
}

const props = withDefaults(
  defineProps<{
    bookmark: Bookmark;
    density?: BookmarkDensity;
  }>(),
  {
    density: 'comfortable',
  }
);

const emit = defineEmits<{
  click: [bm: Bookmark];
  openCurrent: [bm: Bookmark];
  contextmenu: [e: MouseEvent, bm: Bookmark];
  touchstart: [e: TouchEvent, bm: Bookmark];
  touchmove: [];
  touchend: [];
}>();

const imgFailed = ref(false);

watch(
  () => [props.bookmark.favicon, props.bookmark.url],
  () => {
    imgFailed.value = false;
  }
);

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

function handleImgError() {
  imgFailed.value = true;
}

const tooltipText = computed(() => {
  return props.bookmark.description
    ? `${props.bookmark.title} — ${props.bookmark.description}`
    : (props.bookmark.title || props.bookmark.url);
});
</script>

<template>
  <!-- 极简列表视图 -->
  <div
    v-if="density === 'list'"
    class="group relative flex items-center justify-between gap-2.5 px-3 py-1.5 bg-card rounded-[4px] border border-border/50 hover:border-foreground/25 hover:bg-accent/40 transition-colors cursor-pointer select-none overflow-hidden h-[2.375rem] outline-none ring-0"
    style="-webkit-tap-highlight-color: transparent;"
    :title="tooltipText"
    @click="emit('click', bookmark)"
    @contextmenu="emit('contextmenu', $event, bookmark)"
    @touchstart="emit('touchstart', $event, bookmark)"
    @touchmove="emit('touchmove')"
    @touchend="emit('touchend')"
  >
    <div class="size-5 min-w-5 min-h-5 rounded-full bg-muted/60 flex items-center justify-center overflow-hidden shrink-0 p-0.5">
      <img
        v-if="!imgFailed"
        :src="getFaviconSrc(bookmark)"
        :alt="bookmark.title"
        class="size-3.5 max-w-full max-h-full object-contain rounded-full"
        loading="lazy"
        decoding="async"
        @error="handleImgError"
      />
      <div
        v-else
        class="w-full h-full flex items-center justify-center text-white text-[0.5rem] font-bold rounded-full uppercase"
        :style="{ backgroundColor: getAvatarColor(bookmark.title || bookmark.url) }"
      >
        {{ getAvatarChar(bookmark.title, bookmark.url) }}
      </div>
    </div>

    <div class="flex-1 min-w-0 flex items-center gap-2 text-left">
      <span class="text-xs font-semibold text-[#282a2d] dark:text-foreground/90 truncate group-hover:text-primary transition-colors shrink-0 max-w-[45%]">
        {{ bookmark.title }}
      </span>
      <span class="text-[0.6875rem] text-[#6c757d] dark:text-muted-foreground/75 truncate flex-1 min-w-0">
        {{ bookmark.description || bookmark.url }}
      </span>
    </div>

    <button
      type="button"
      class="size-[1.125rem] rounded-full border border-muted-foreground/25 hover:border-primary/60 hover:bg-primary/10 flex items-center justify-center text-muted-foreground/55 hover:text-primary opacity-25 group-hover:opacity-100 shrink-0 transition-all cursor-pointer select-none outline-none"
      title="在当前标签页打开"
      @click.stop="emit('openCurrent', bookmark)"
      @touchstart.stop
    >
      <ChevronRight class="size-2.5 stroke-[2]" />
    </button>
  </div>

  <!-- 舒适 / 紧凑卡片视图 -->
  <div
    v-else
    class="group relative flex items-center justify-between bg-card rounded-[3.5px] border-0 dark:border dark:border-border/75 shadow-[0_0_20px_-5px_rgba(158,158,158,0.2)] hover:shadow-[0_26px_40px_-24px_rgba(0,36,100,0.3)] dark:shadow-none dark:hover:shadow-none dark:hover:border-foreground/25 dark:hover:bg-accent/40 hover:-translate-y-1 transition-[transform,box-shadow,border-color,background-color] duration-150 ease-out cursor-pointer select-none overflow-hidden outline-none ring-0"
    :class="
      density === 'compact'
        ? 'gap-2 px-2.5 py-1.5 h-[2.75rem] sm:h-[2.875rem]'
        : 'gap-2.5 sm:gap-3 px-3 sm:px-3.5 py-2 sm:py-2.5 h-[3.625rem] sm:h-[3.875rem] hover:-translate-y-1.5'
    "
    style="-webkit-tap-highlight-color: transparent;"
    :title="tooltipText"
    @click="emit('click', bookmark)"
    @contextmenu="emit('contextmenu', $event, bookmark)"
    @touchstart="emit('touchstart', $event, bookmark)"
    @touchmove="emit('touchmove')"
    @touchend="emit('touchend')"
  >
    <!-- 左侧: 圆形组件包裹网站图标 -->
    <div
      class="rounded-full bg-muted/60 flex items-center justify-center overflow-hidden shrink-0 p-1 group-hover:scale-105 transition-transform duration-200"
      :class="
        density === 'compact'
          ? 'size-6 min-w-6 min-h-6 max-w-6 max-h-6'
          : 'size-[1.625rem] sm:size-8 min-w-[1.625rem] sm:min-w-8 min-h-[1.625rem] sm:min-h-8 max-w-[1.625rem] sm:max-w-8 max-h-[1.625rem] sm:max-h-8'
      "
    >
      <img
        v-if="!imgFailed"
        :src="getFaviconSrc(bookmark)"
        :alt="bookmark.title"
        class="max-w-full max-h-full object-contain rounded-full"
        :class="density === 'compact' ? 'size-3.5' : 'size-3.5 sm:size-4'"
        loading="lazy"
        decoding="async"
        @error="handleImgError"
      />
      <div
        v-else
        class="w-full h-full flex items-center justify-center text-white text-[0.5rem] sm:text-[0.625rem] font-bold rounded-full uppercase"
        :style="{ backgroundColor: getAvatarColor(bookmark.title || bookmark.url) }"
      >
        {{ getAvatarChar(bookmark.title, bookmark.url) }}
      </div>
    </div>

    <!-- 中间: 标题与描述信息 -->
    <div class="flex-1 min-w-0 flex flex-col justify-center text-left">
      <div class="flex items-center gap-1 min-w-0">
        <span
          class="font-bold text-[#282a2d] dark:text-foreground/90 truncate group-hover:text-primary transition-colors"
          :class="density === 'compact' ? 'text-[0.71875rem] leading-[1.3]' : 'text-[0.75rem] sm:text-[0.765625rem] leading-[1.5]'"
        >
          {{ bookmark.title }}
        </span>
      </div>
      <div
        class="font-normal text-[#6c757d] dark:text-muted-foreground/75 truncate"
        :class="density === 'compact' ? 'text-[0.625rem] leading-[1.25]' : 'text-[0.65625rem] leading-[1.5]'"
      >
        {{ bookmark.description || bookmark.url }}
      </div>
    </div>

    <!-- 右侧: 轻量圆环右箭头按钮 (点击在当前标签页打开书签) -->
    <button
      type="button"
      class="size-[1.125rem] sm:size-5 rounded-full border border-muted-foreground/25 hover:border-primary/60 hover:bg-primary/10 flex items-center justify-center text-muted-foreground/55 hover:text-primary opacity-20 group-hover:opacity-100 shrink-0 transition-all cursor-pointer select-none outline-none"
      title="在当前标签页打开"
      @click.stop="emit('openCurrent', bookmark)"
      @touchstart.stop
    >
      <ChevronRight class="size-2.5 sm:size-3 stroke-[2]" />
    </button>
  </div>
</template>
