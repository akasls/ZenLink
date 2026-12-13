<script setup lang="ts">
import type { Component } from 'vue';
import { Loader2 } from 'lucide-vue-next';

defineProps<{
  loading?: boolean;
  loadingText?: string;
  title?: string;
  description?: string;
  icon?: Component;
}>();
</script>

<template>
  <div
    v-if="loading"
    class="py-16 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground"
  >
    <Loader2 class="size-5 animate-spin text-primary" />
    <span>{{ loadingText || '加载中...' }}</span>
  </div>
  <div
    v-else
    class="py-16 px-4 flex flex-col items-center justify-center gap-2 text-center text-xs text-muted-foreground"
  >
    <component :is="icon" v-if="icon" class="size-8 opacity-35" />
    <p v-if="title" class="font-medium text-foreground/80 m-0">{{ title }}</p>
    <p v-if="description" class="text-[11px] text-muted-foreground m-0 max-w-sm">
      {{ description }}
    </p>
    <div v-if="$slots.default" class="mt-2 flex items-center justify-center gap-2">
      <slot />
    </div>
  </div>
</template>
