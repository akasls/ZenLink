<script setup lang="ts">
import { ref } from 'vue';
import type { HTMLAttributes } from 'vue';
import { cn } from '@/utils/cn';

const modelValue = defineModel<string>();

const props = defineProps<{
  class?: HTMLAttributes['class'];
}>();

const textareaRef = ref<HTMLTextAreaElement | null>(null);

defineExpose({
  focus: () => textareaRef.value?.focus(),
  textarea: textareaRef,
});
</script>

<template>
  <textarea
    ref="textareaRef"
    v-model="modelValue"
    :class="
      cn(
        'flex min-h-[60px] w-full rounded-md border border-input bg-background px-3 py-2 text-xs shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 text-foreground resize-none',
        props.class
      )
    "
  />
</template>
