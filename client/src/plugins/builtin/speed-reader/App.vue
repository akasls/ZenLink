<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { BookOpen, MonitorPlay, Volume2, Layers } from 'lucide-vue-next';
import { PluginSuiteShell, type SuiteToolItem } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

const TOOLS: SuiteToolItem[] = [
  { id: 'speed-reader', label: '专注速读', icon: BookOpen, component: defineAsyncComponent(() => import('@/plugins/modules/speed-reader-core.vue')) },
  { id: 'teleprompter', label: '演说提词器', icon: MonitorPlay, component: defineAsyncComponent(() => import('@/plugins/modules/teleprompter.vue')) },
  { id: 'text-speech', label: '语音朗读', icon: Volume2, component: defineAsyncComponent(() => import('@/plugins/modules/text-speech.vue')) },
  { id: 'flashcards', label: '闪卡记忆', icon: Layers, component: defineAsyncComponent(() => import('@/plugins/modules/flashcards.vue')) },
];
</script>

<template>
  <PluginSuiteShell suite-key="speed-reader" :tools="TOOLS" default-tool-id="speed-reader" :active="active" />
</template>
