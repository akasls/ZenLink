<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { Bot, ArrowUpRight, MessageSquare, Plus } from 'lucide-vue-next';
import { aiApi } from '@/api';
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

const conversations = ref<any[]>([]);
let hasLoaded = false;

async function load(force = false) {
  if (!props.isLoggedIn) {
    conversations.value = [];
    hasLoaded = false;
    return;
  }
  if (!force && hasLoaded) return;
  try {
    const { data } = await aiApi.getConversations();
    conversations.value = (data?.conversations || []).slice(0, 5);
    hasLoaded = true;
  } catch {
    conversations.value = [];
  }
}

onMounted(() => load(true));
watch(() => props.isLoggedIn, () => load(true));

function openAi(payload?: Record<string, any>) {
  if (props.isLoggedIn) emit('openApp', 'ai', payload);
  else emit('openLogin', 'ai');
}
</script>

<template>
  <div class="h-full flex flex-col justify-between select-none">
    <div
      class="flex items-center justify-between gap-2 border-b border-foreground/10 shrink-0"
      :class="size === '2x1' ? 'pb-1' : 'pb-1.5'"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <Bot class="size-3.5 text-foreground/80 shrink-0" />
        <span class="text-xs font-semibold text-foreground/95 truncate">{{ config?.title || 'AI 助手' }}</span>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button
          v-if="isLoggedIn"
          type="button"
          class="size-5 rounded-full bg-primary hover:opacity-90 text-primary-foreground flex items-center justify-center transition-opacity cursor-pointer"
          title="开启新对话"
          @click="openAi({ createNew: true })"
        >
          <Plus class="size-3 stroke-[2.4]" />
        </button>
        <button
          type="button"
          class="size-5 rounded-md hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
          title="打开 AI 助手"
          @click="openAi()"
        >
          <ArrowUpRight class="size-3.5" />
        </button>
      </div>
    </div>

    <div
      v-if="isLoggedIn && conversations.length > 0"
      class="flex-1 overflow-y-auto min-h-0"
      :class="size === '2x1' ? 'pt-1 flex items-center' : 'py-1.5 space-y-1'"
    >
      <button
        v-for="c in conversations.slice(0, size === '2x1' ? 1 : 4)"
        :key="c.id"
        type="button"
        class="w-full flex items-center gap-2 px-1.5 rounded-md hover:bg-foreground/[0.06] text-left transition-colors cursor-pointer"
        :class="size === '2x1' ? 'py-0.5' : 'py-1.5'"
        @click="openAi({ conversationId: c.id })"
      >
        <MessageSquare class="size-3.5 text-muted-foreground shrink-0" />
        <span class="text-xs text-foreground/85 truncate flex-1">{{ c.title || '新对话' }}</span>
      </button>
    </div>

    <div v-else class="flex-1 flex flex-col items-center justify-center text-center gap-2 py-2">
      <p class="text-[11px] text-muted-foreground leading-relaxed m-0">
        {{ isLoggedIn ? '暂无历史对话，点击 + 开始对话' : '多模型对话与站内笔记上下文引用' }}
      </p>
      <button
        type="button"
        class="px-2.5 py-1 rounded-md bg-foreground/10 hover:bg-foreground/15 text-foreground text-[11px] font-medium transition-colors cursor-pointer"
        @click="openAi()"
      >
        {{ isLoggedIn ? '进入对话' : '登录后使用' }}
      </button>
    </div>
  </div>
</template>
