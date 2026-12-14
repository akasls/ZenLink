<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { Calculator, ArrowLeftRight, Landmark, Wallet, Users, CalendarRange } from 'lucide-vue-next';
import { PluginSuiteShell, type SuiteToolItem } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

const TOOLS: SuiteToolItem[] = [
  { id: 'calculator', label: '标准计算器', group: '日常计算', icon: Calculator, component: defineAsyncComponent(() => import('@/plugins/modules/calculator-core.vue')) },
  { id: 'converter', label: '单位与汇率', group: '日常计算', icon: ArrowLeftRight, component: defineAsyncComponent(() => import('@/plugins/modules/converter.vue')) },
  { id: 'date-calc', label: '日期推算', group: '日常计算', icon: CalendarRange, component: defineAsyncComponent(() => import('@/plugins/modules/date-calc.vue')) },
  { id: 'finance-calc', label: '理财与房贷', group: '财务估算', icon: Landmark, component: defineAsyncComponent(() => import('@/plugins/modules/finance-calc.vue')) },
  { id: 'salary-tax', label: '薪资个税估算', group: '财务估算', icon: Wallet, component: defineAsyncComponent(() => import('@/plugins/modules/salary-tax.vue')) },
  { id: 'split-bill', label: 'AA 分账', group: '财务估算', icon: Users, component: defineAsyncComponent(() => import('@/plugins/modules/split-bill.vue')) },
];
</script>

<template>
  <PluginSuiteShell suite-key="calculator" :tools="TOOLS" default-tool-id="calculator" :active="active" />
</template>
