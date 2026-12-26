<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { Bot, MessageSquare, Plus } from 'lucide-vue-next';
import { aiApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useWindowCloseRefresh } from '@/composables/useWindowCloseRefresh';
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

const authStore = useAuthStore();
const conversations = ref<any[]>([]);
let hasLoaded = false;
let inFlight = false;

async function load(force = false) {
  if (!props.isLoggedIn || !authStore.isAdmin || props.size === '1x1') {
    if (!props.isLoggedIn || !authStore.isAdmin) {
      conversations.value = [];
      hasLoaded = false;
    }
    return;
  }
  if ((!force && hasLoaded) || inFlight) return;
  inFlight = true;
  try {
    const { data } = await aiApi.getConversations();
    if (!authStore.isAdmin) return;
    conversations.value = (data?.conversations || []).slice(0, 5);
    hasLoaded = true;
  } catch {
    // Preserve last known list on transient network error
  } finally {
    inFlight = false;
  }
}

onMounted(() => load(true));
watch([() => props.isLoggedIn, () => authStore.isAdmin], () => load(true));
watch(() => props.size, (sz) => {
  if (sz !== '1x1' && props.isLoggedIn && authStore.isAdmin && !hasLoaded) load(true);
});
useWindowCloseRefresh('ai', () => load(true));

function openAi(payload?: Record<string, any>) {
  if (props.isLoggedIn) emit('openApp', 'ai', payload);
  else emit('openLogin', 'ai');
}
</script>

<template>
  <div
    class="h-full flex flex-col bg-card text-foreground select-none cursor-pointer"
    @click="openAi()"
  >
    <!-- Clean Unified iOS Card Header -->
    <div class="zen-widget-header px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2 shrink-0 bg-card border-b border-border/60">
      <div class="flex items-center gap-1.5 min-w-0">
        <span
          class="size-5 rounded-[6px] flex items-center justify-center text-white shrink-0 shadow-xs"
          style="background: linear-gradient(135deg, #6366f1 0%, #2563eb 100%)"
        >
          <Bot class="size-3 stroke-[2.2]" />
        </span>
        <span class="text-xs font-semibold text-foreground truncate">{{ config?.title || 'AI 助手' }}</span>
      </div>
      <div class="flex items-center gap-1 shrink-0" @click.stop>
        <button
          v-if="isLoggedIn && authStore.isAdmin"
          type="button"
          class="size-5 rounded-full bg-indigo-500/15 hover:bg-indigo-500 text-indigo-600 dark:text-indigo-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          title="开启新对话"
          @click="openAi({ createNew: true })"
        >
          <Plus class="size-3 stroke-[2.5]" />
        </button>
      </div>
    </div>

    <div
      v-if="isLoggedIn && authStore.isAdmin && conversations.length > 0"
      class="flex-1 bg-card overflow-y-auto px-2.5 min-h-0"
      :class="size === '2x1' ? 'py-1 flex items-center' : 'py-2 space-y-0.5'"
    >
      <button
        v-for="c in conversations.slice(0, size === '2x1' ? 1 : 4)"
        :key="c.id"
        type="button"
        class="w-full flex items-center gap-2 px-2 rounded-xl hover:bg-indigo-500/10 text-left transition-colors cursor-pointer border-b border-border/50 last:border-b-0"
        :class="size === '2x1' ? 'py-1' : 'py-1.5'"
        @click.stop="openAi({ conversationId: c.id })"
      >
        <MessageSquare class="size-3.5 text-indigo-500 dark:text-indigo-400 shrink-0" />
        <span class="text-xs font-medium text-foreground truncate flex-1">{{ c.title || '新对话' }}</span>
      </button>
    </div>

    <div v-else class="flex-1 bg-card flex flex-col items-center justify-center text-center gap-2 p-3">
      <p class="text-[11px] text-muted-foreground leading-relaxed m-0">
        {{ authStore.isAdmin ? '暂无历史对话，点击 + 开始对话' : '多模型对话与站内笔记上下文引用' }}
      </p>
      <button
        type="button"
        class="px-3 py-1 rounded-full bg-indigo-500/12 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-[11px] font-medium transition-colors cursor-pointer"
        @click.stop="openAi()"
      >
        {{ authStore.isAdmin ? '进入对话' : (isLoggedIn ? '仅管理员可用' : '登录后使用') }}
      </button>
    </div>
  </div>
</template>
