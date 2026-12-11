<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Input } from '@/components/ui/input';
import BookmarkSquircleIcon from '@/components/desktop/BookmarkSquircleIcon.vue';
import {
  IOS_GRADIENTS,
  parseMonogramFavicon,
  buildMonogramFavicon,
  getMonogram,
} from '@/utils/avatar';

const props = defineProps<{
  title: string;
  url: string;
}>();

const favicon = defineModel<string>({ default: '' });

const iconMode = ref<'image' | 'monogram'>('image');
const gradientIdx = ref(0);
const monogramText = ref('');
const cachedImageUrl = ref('');

function syncFromModel(val: string) {
  const parsed = parseMonogramFavicon(val);
  if (parsed) {
    iconMode.value = 'monogram';
    gradientIdx.value = parsed.gradientIndex ?? 0;
    monogramText.value = parsed.text;
  } else {
    iconMode.value = 'image';
    cachedImageUrl.value = val || '';
  }
}

watch(
  () => favicon.value,
  (val) => {
    syncFromModel(val || '');
  },
  { immediate: true }
);

function switchMode(next: 'image' | 'monogram') {
  if (iconMode.value === next) return;
  iconMode.value = next;
  if (next === 'monogram') {
    favicon.value = buildMonogramFavicon(gradientIdx.value, monogramText.value);
  } else {
    favicon.value = cachedImageUrl.value;
  }
}

function selectGradient(idx: number) {
  gradientIdx.value = idx;
  iconMode.value = 'monogram';
  favicon.value = buildMonogramFavicon(idx, monogramText.value);
}

function onMonogramTextInput(val: string | number | undefined) {
  const text = String(val ?? '').slice(0, 4);
  monogramText.value = text;
  if (iconMode.value === 'monogram') {
    favicon.value = buildMonogramFavicon(gradientIdx.value, text);
  }
}

function onImageUrlInput(val: string | number | undefined) {
  const s = String(val ?? '');
  cachedImageUrl.value = s;
  favicon.value = s;
}

const previewBookmark = computed(() => ({
  id: 0,
  title: props.title || '书签',
  url: props.url || '',
  favicon: favicon.value || '',
}));

const autoMonogramPlaceholder = computed(() => getMonogram(props.title, props.url));
</script>

<template>
  <div class="space-y-2.5 rounded-xl border border-border/70 bg-muted/25 p-3">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2.5 min-w-0">
        <BookmarkSquircleIcon :bookmark="previewBookmark" size="sm" class="shrink-0" />
        <div class="min-w-0">
          <div class="text-xs font-medium text-foreground">书签图标</div>
          <div class="text-[11px] text-muted-foreground truncate">
            {{ iconMode === 'image' ? '自动抓取或自定义图片链接' : '纯色 Apple 渐变字母图标' }}
          </div>
        </div>
      </div>

      <div class="inline-flex items-center rounded-lg border border-border bg-background p-0.5 text-[11px] shrink-0">
        <button
          type="button"
          class="px-2 py-1 rounded-md font-medium transition-colors cursor-pointer"
          :class="
            iconMode === 'image'
              ? 'bg-primary text-primary-foreground shadow-2xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="switchMode('image')"
        >
          网站图标
        </button>
        <button
          type="button"
          class="px-2 py-1 rounded-md font-medium transition-colors cursor-pointer"
          :class="
            iconMode === 'monogram'
              ? 'bg-primary text-primary-foreground shadow-2xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="switchMode('monogram')"
        >
          渐变字母
        </button>
      </div>
    </div>

    <div v-if="iconMode === 'image'">
      <Input
        :model-value="cachedImageUrl"
        placeholder="留空自动抓取，或填写图标 URL"
        class="text-xs h-8"
        @update:model-value="onImageUrlInput"
      />
    </div>

    <div v-else class="space-y-2">
      <div class="flex items-center gap-1.5 flex-wrap">
        <button
          v-for="(grad, idx) in IOS_GRADIENTS"
          :key="idx"
          type="button"
          class="size-5 rounded-full transition-transform cursor-pointer border-0"
          :class="gradientIdx === idx ? 'ring-2 ring-primary ring-offset-2 ring-offset-background scale-110' : 'hover:scale-110'"
          :style="{ background: `linear-gradient(145deg, ${grad[0]} 0%, ${grad[1]} 100%)` }"
          :title="`配色 ${idx + 1}`"
          @click="selectGradient(idx)"
        />
      </div>
      <Input
        :model-value="monogramText"
        :placeholder="`图标文字（留空默认显示 ${autoMonogramPlaceholder}）`"
        maxlength="4"
        class="text-xs h-8"
        @update:model-value="onMonogramTextInput"
      />
    </div>
  </div>
</template>
