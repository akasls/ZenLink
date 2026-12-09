<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { CheckSquare, Circle, CheckCircle2, Plus, ArrowUpRight, Lock } from 'lucide-vue-next';
import { remindersApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
  isLoggedIn: boolean;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
  openLogin: [targetView: string];
}>();

const items = ref<any[]>([]);
const loading = ref(false);
const quickText = ref('');
const adding = ref(false);

async function load() {
  if (!props.isLoggedIn || props.size === '1x1') {
    items.value = [];
    return;
  }
  loading.value = true;
  try {
    const { data } = await remindersApi.getAll({ status: 'pending' });
    items.value = (data?.reminders || []).slice(0, 8);
  } catch {
    items.value = [];
  } finally {
    loading.value = false;
  }
}

async function handleQuickAdd() {
  const text = quickText.value.trim();
  if (!text || adding.value) return;
  adding.value = true;
  try {
    await remindersApi.quickCreate({ text, type: 'todo' });
    quickText.value = '';
    await load();
  } catch {
    toast.error('创建待办失败');
  } finally {
    adding.value = false;
  }
}

async function toggleDone(item: any) {
  try {
    await remindersApi.update(item.id, { status: 'completed' });
    items.value = items.value.filter((i) => i.id !== item.id);
    toast.success('已完成');
  } catch {
    toast.error('操作失败');
  }
}

onMounted(load);
watch([() => props.isLoggedIn, () => props.size], load);
</script>

<template>
  <button
    v-if="size === '1x1'"
    type="button"
    class="w-full h-full flex flex-col items-center justify-center gap-2 text-center select-none cursor-pointer bg-transparent border-0 p-0 outline-none group"
    @click="isLoggedIn ? emit('openApp', 'reminders') : emit('openLogin', 'reminders')"
  >
    <div class="size-11 rounded-2xl bg-foreground/10 group-hover:bg-foreground/15 flex items-center justify-center transition-all group-hover:scale-105">
      <CheckSquare class="size-5 text-foreground/90 stroke-[1.8]" />
    </div>
    <span class="text-xs font-medium text-foreground/90 truncate max-w-full">
      {{ config?.title || '待办提醒' }}
    </span>
  </button>

  <div v-else class="h-full flex flex-col justify-between">
    <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-foreground/10 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <CheckSquare class="size-3.5 text-foreground/75 shrink-0" />
        <span class="text-xs font-semibold text-foreground/90 truncate">{{ config?.title || '待办提醒' }}</span>
        <span v-if="isLoggedIn" class="text-[10px] font-mono text-muted-foreground">{{ items.length }}</span>
      </div>
      <button
        type="button"
        class="size-6 rounded-md hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
        title="打开待办与订阅"
        @click="isLoggedIn ? emit('openApp', 'reminders') : emit('openLogin', 'reminders')"
      >
        <ArrowUpRight class="size-3.5" />
      </button>
    </div>

    <div v-if="!isLoggedIn" class="flex-1 flex flex-col items-center justify-center text-center gap-2 py-2">
      <Lock class="size-4 text-muted-foreground/60" />
      <p class="text-[11px] text-muted-foreground m-0">登录后查看并勾选待办</p>
      <button
        type="button"
        class="px-2.5 py-1 rounded-md text-[11px] font-medium bg-foreground/10 hover:bg-foreground/15 text-foreground transition-colors cursor-pointer"
        @click="emit('openLogin', 'reminders')"
      >
        立即登录
      </button>
    </div>

    <template v-else>
      <div class="flex-1 overflow-y-auto py-1.5 space-y-1 min-h-0">
        <div
          v-for="item in items.slice(0, size === '2x1' ? 2 : 5)"
          :key="item.id"
          class="group flex items-center gap-2 px-1.5 py-1 rounded-md hover:bg-foreground/[0.05] transition-colors"
        >
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground transition-colors shrink-0 cursor-pointer"
            title="标记完成"
            @click="toggleDone(item)"
          >
            <Circle class="size-3.5 group-hover:hidden" />
            <CheckCircle2 class="size-3.5 hidden group-hover:block text-emerald-600 dark:text-emerald-400" />
          </button>
          <button
            type="button"
            class="text-xs text-foreground/85 truncate flex-1 text-left bg-transparent border-0 p-0 cursor-pointer hover:text-foreground"
            @click="emit('openApp', 'reminders', { reminderId: item.id, query: item.title })"
          >
            {{ item.title }}
          </button>
        </div>
        <div v-if="!loading && items.length === 0" class="h-full flex items-center justify-center text-[11px] text-muted-foreground py-3">
          暂无待办，轻装上阵
        </div>
      </div>

      <form v-if="size !== '2x1'" class="flex items-center gap-1.5 pt-1.5 border-t border-foreground/10 shrink-0" @submit.prevent="handleQuickAdd">
        <input
          v-model="quickText"
          type="text"
          class="flex-1 min-w-0 bg-foreground/[0.04] rounded-md px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:bg-foreground/[0.07] transition-colors"
          placeholder="快速添加待办..."
        />
        <button
          type="submit"
          :disabled="adding || !quickText.trim()"
          class="size-6 rounded-md bg-foreground text-background disabled:opacity-40 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <Plus class="size-3.5" />
        </button>
      </form>
    </template>
  </div>
</template>
