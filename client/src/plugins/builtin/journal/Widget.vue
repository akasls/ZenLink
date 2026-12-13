<script setup lang="ts">
import { computed } from 'vue';
import { BookHeart } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
const authStore = useAuthStore();

const latestEntry = computed(() => {
  try {
    const key = authStore.isLoggedIn ? 'zl_journal_entries_v1' : 'zl_journal_entries_guest_v1';
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const list = JSON.parse(raw);
    return Array.isArray(list) && list.length > 0 ? list[0] : null;
  } catch {
    return null;
  }
});
</script>

<template>
  <div class="h-full w-full p-3 bg-card text-foreground flex flex-col justify-between select-none overflow-hidden">
    <div class="flex items-center justify-between gap-2">
      <span class="text-[11px] font-semibold text-muted-foreground">手记日记</span>
      <span class="size-5 rounded-full bg-indigo-500/15 text-indigo-500 flex items-center justify-center">
        <BookHeart class="size-3" />
      </span>
    </div>
    <div v-if="latestEntry" class="my-auto min-w-0">
      <div class="text-xs font-semibold truncate">{{ latestEntry.mood }} {{ latestEntry.title || '今日手记' }}</div>
      <div class="text-[10.5px] text-muted-foreground line-clamp-2 mt-0.5 leading-snug">
        {{ latestEntry.content || '记录此刻的心情与灵感...' }}
      </div>
    </div>
    <div v-else class="my-auto text-xs text-muted-foreground">写下今天值得铭记的小事</div>
    <div class="text-[10px] text-muted-foreground tabular-nums truncate">
      {{ latestEntry ? latestEntry.date : '点击开始记录' }}
    </div>
  </div>
</template>
