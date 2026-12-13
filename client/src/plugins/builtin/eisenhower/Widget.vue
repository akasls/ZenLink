<script setup lang="ts">
import { computed } from 'vue';
import { LayoutGrid } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
const authStore = useAuthStore();

const counts = computed(() => {
  const res = { q1: 0, q2: 0, q3: 0, q4: 0 };
  try {
    const key = authStore.isLoggedIn ? 'zl_eisenhower_v1' : 'zl_eisenhower_guest_v1';
    const raw = localStorage.getItem(key);
    if (!raw) return res;
    const list = JSON.parse(raw);
    if (Array.isArray(list)) {
      for (const item of list) {
        if (!item.done && item.quad in res) {
          res[item.quad as keyof typeof res]++;
        }
      }
    }
  } catch {}
  return res;
});
</script>

<template>
  <div class="h-full w-full p-3 bg-card text-foreground flex flex-col justify-between select-none">
    <div class="flex items-center justify-between">
      <span class="text-[11px] font-semibold text-muted-foreground">四象限矩阵</span>
      <LayoutGrid class="size-3.5 text-rose-500" />
    </div>
    <div class="grid grid-cols-2 gap-1.5 my-auto pt-1">
      <div class="rounded-lg bg-rose-500/12 text-rose-500 px-2 py-1 text-center">
        <div class="text-[9px] opacity-80">重要紧急</div>
        <div class="text-xs font-bold tabular-nums">{{ counts.q1 }}</div>
      </div>
      <div class="rounded-lg bg-sky-500/12 text-sky-500 px-2 py-1 text-center">
        <div class="text-[9px] opacity-80">重要不急</div>
        <div class="text-xs font-bold tabular-nums">{{ counts.q2 }}</div>
      </div>
      <div class="rounded-lg bg-amber-500/12 text-amber-500 px-2 py-1 text-center">
        <div class="text-[9px] opacity-80">紧急不重</div>
        <div class="text-xs font-bold tabular-nums">{{ counts.q3 }}</div>
      </div>
      <div class="rounded-lg bg-foreground/[0.06] text-muted-foreground px-2 py-1 text-center">
        <div class="text-[9px] opacity-80">不急不重</div>
        <div class="text-xs font-bold tabular-nums">{{ counts.q4 }}</div>
      </div>
    </div>
  </div>
</template>
