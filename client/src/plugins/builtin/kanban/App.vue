<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { Columns3, LayoutGrid, ClipboardList } from 'lucide-vue-next';
import { PluginSuiteShell, type SuiteToolItem } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

const TOOLS: SuiteToolItem[] = [
  { id: 'kanban', label: '极简看板', icon: Columns3, component: defineAsyncComponent(() => import('@/plugins/modules/kanban-core.vue')) },
  { id: 'eisenhower', label: '四象限矩阵', icon: LayoutGrid, component: defineAsyncComponent(() => import('@/plugins/modules/eisenhower.vue')) },
  { id: 'worklog', label: '日报助手', icon: ClipboardList, component: defineAsyncComponent(() => import('@/plugins/modules/worklog.vue')) },
];
</script>

<template>
  <PluginSuiteShell suite-key="kanban" :tools="TOOLS" default-tool-id="kanban" :active="active" />
</template>
