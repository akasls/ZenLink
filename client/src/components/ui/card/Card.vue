<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '@/utils/cn';

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();
</script>

<template>
  <div
    :class="
      cn(
        'rounded-2xl border border-border/75 bg-card/90 backdrop-blur-md text-card-foreground shadow-sm',
        props.class
      )
    "
  >
    <slot />
  </div>
</template>
