<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { Timer, Headphones, Flame } from 'lucide-vue-next';
import { PluginSuiteShell, type SuiteToolItem } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

const TOOLS: SuiteToolItem[] = [
  { id: 'pomodoro', label: '番茄专注', icon: Timer, component: defineAsyncComponent(() => import('@/plugins/modules/pomodoro-core.vue')) },
  { id: 'ambience', label: '专注白噪', icon: Headphones, component: defineAsyncComponent(() => import('@/plugins/modules/ambience.vue')) },
  { id: 'hiit-timer', label: 'HIIT 间歇训练', icon: Flame, component: defineAsyncComponent(() => import('@/plugins/modules/hiit-timer.vue')) },
];
</script>

<template>
  <PluginSuiteShell suite-key="pomodoro" :tools="TOOLS" default-tool-id="pomodoro" :active="active" />
</template>
