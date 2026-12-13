<script setup lang="ts">
defineProps<{
  /** 纯文字标题（全站统一不展示左侧图标，保持清爽一致） */
  title: string;
  /** 可选条目计数徽章 */
  count?: number | string | null;
  /** 可选副标题说明 */
  subtitle?: string;
}>();
</script>

<template>
  <div
    class="pb-3 border-b shrink-0 space-y-2.5"
    :style="{ borderColor: 'var(--zen-glass-border)' }"
  >
    <div class="flex items-center justify-between gap-2">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-sm font-semibold text-foreground truncate">{{ title }}</span>
          <span
            v-if="count !== undefined && count !== null"
            class="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground shrink-0"
          >
            {{ count }}
          </span>
        </div>
        <p v-if="subtitle" class="text-[11px] text-muted-foreground mt-0.5 m-0 truncate">
          {{ subtitle }}
        </p>
      </div>
      <div v-if="$slots.actions" class="flex items-center gap-1.5 shrink-0">
        <slot name="actions" />
      </div>
    </div>
    <slot name="toolbar" />
  </div>
</template>
