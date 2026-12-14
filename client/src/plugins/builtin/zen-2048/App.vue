<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { Grid2x2, Dices, Keyboard, Music } from 'lucide-vue-next';
import { PluginSuiteShell, type SuiteToolItem } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

const TOOLS: SuiteToolItem[] = [
  { id: 'zen-2048', label: '极简 2048', icon: Grid2x2, component: defineAsyncComponent(() => import('@/plugins/modules/zen-2048-core.vue')) },
  { id: 'decision-wheel', label: '幸运决策', icon: Dices, component: defineAsyncComponent(() => import('@/plugins/modules/decision-wheel.vue')) },
  { id: 'typing-lab', label: '键速实验室', icon: Keyboard, component: defineAsyncComponent(() => import('@/plugins/modules/typing-lab.vue')) },
  { id: 'metronome', label: '节拍与钢琴', icon: Music, component: defineAsyncComponent(() => import('@/plugins/modules/metronome.vue')) },
];
</script>

<template>
  <PluginSuiteShell suite-key="zen-2048" :tools="TOOLS" default-tool-id="zen-2048" :active="active" />
</template>
