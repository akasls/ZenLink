<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { Globe, Timer, Sunset, Hourglass } from 'lucide-vue-next';
import { PluginSuiteShell, type SuiteToolItem } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

const TOOLS: SuiteToolItem[] = [
  { id: 'world-clock', label: '世界时钟', icon: Globe, component: defineAsyncComponent(() => import('@/plugins/modules/world-clock.vue')) },
  { id: 'stopwatch-timer', label: '秒表与倒计时', icon: Timer, component: defineAsyncComponent(() => import('@/plugins/modules/stopwatch-timer.vue')) },
  { id: 'offwork-timer', label: '下班倒计时', icon: Sunset, component: defineAsyncComponent(() => import('@/plugins/modules/offwork-timer.vue')) },
  { id: 'life-progress', label: '时光进度', icon: Hourglass, component: defineAsyncComponent(() => import('@/plugins/modules/life-progress.vue')) },
];
</script>

<template>
  <PluginSuiteShell suite-key="desktop-clock" :tools="TOOLS" default-tool-id="world-clock" :active="active" />
</template>
