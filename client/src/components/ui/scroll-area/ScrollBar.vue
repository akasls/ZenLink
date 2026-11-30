<script setup lang="ts">
import { computed, type HTMLAttributes } from 'vue';
import {
  ScrollAreaScrollbar,
  type ScrollAreaScrollbarProps,
  ScrollAreaThumb,
} from 'radix-vue';
import { cn } from '@/utils/cn';

const props = withDefaults(
  defineProps<ScrollAreaScrollbarProps & { class?: HTMLAttributes['class'] }>(),
  {
    orientation: 'vertical',
  }
);

const delegatedProps = computed(() => {
  const { class: _, ...delegated } = props;
  return delegated;
});
</script>

<template>
  <ScrollAreaScrollbar
    v-bind="delegatedProps"
    :class="
      cn(
        'hidden pointer-events-none select-none',
        props.class
      )
    "
  >
    <ScrollAreaThumb class="hidden" />
  </ScrollAreaScrollbar>
</template>
