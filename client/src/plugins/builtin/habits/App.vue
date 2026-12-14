<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { CheckCircle2, Droplets, Wind, Eye, Moon } from 'lucide-vue-next';
import { PluginSuiteShell, type SuiteToolItem } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

const TOOLS: SuiteToolItem[] = [
  { id: 'habits', label: '习惯打卡', icon: CheckCircle2, component: defineAsyncComponent(() => import('@/plugins/modules/habits-core.vue')) },
  { id: 'water-health', label: '饮水与健康', icon: Droplets, component: defineAsyncComponent(() => import('@/plugins/modules/water-health.vue')) },
  { id: 'breathe', label: '正念呼吸', icon: Wind, component: defineAsyncComponent(() => import('@/plugins/modules/breathe.vue')) },
  { id: 'eye-care', label: '护眼夜览', icon: Eye, component: defineAsyncComponent(() => import('@/plugins/modules/eye-care.vue')) },
  { id: 'sleep-cycle', label: '睡眠周期', icon: Moon, component: defineAsyncComponent(() => import('@/plugins/modules/sleep-cycle.vue')) },
];
</script>

<template>
  <PluginSuiteShell suite-key="habits" :tools="TOOLS" default-tool-id="habits" :active="active" />
</template>
