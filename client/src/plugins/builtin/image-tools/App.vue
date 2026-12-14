<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import { ImageDown, Palette, Sparkles, AppWindow, Waves, Maximize2, Monitor } from 'lucide-vue-next';
import { PluginSuiteShell, type SuiteToolItem } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

const TOOLS: SuiteToolItem[] = [
  { id: 'image-tools', label: '图片压缩与转换', group: '图像与图标', icon: ImageDown, component: defineAsyncComponent(() => import('@/plugins/modules/image-tools-core.vue')) },
  { id: 'icon-maker', label: '图标工坊', group: '图像与图标', icon: AppWindow, component: defineAsyncComponent(() => import('@/plugins/modules/icon-maker.vue')) },
  { id: 'wave-studio', label: 'SVG 波浪工坊', group: '图像与图标', icon: Waves, component: defineAsyncComponent(() => import('@/plugins/modules/wave-studio.vue')) },
  { id: 'color-studio', label: '调色工坊', group: '视觉与样式', icon: Palette, component: defineAsyncComponent(() => import('@/plugins/modules/color-studio.vue')) },
  { id: 'css-lab', label: '毛玻璃与阴影', group: '视觉与样式', icon: Sparkles, component: defineAsyncComponent(() => import('@/plugins/modules/css-lab.vue')) },
  { id: 'aspect-calc', label: '比例与屏幕计算', group: '屏幕与尺寸', icon: Maximize2, component: defineAsyncComponent(() => import('@/plugins/modules/aspect-calc.vue')) },
  { id: 'display-test', label: '屏幕检测', group: '屏幕与尺寸', icon: Monitor, component: defineAsyncComponent(() => import('@/plugins/modules/display-test.vue')) },
];
</script>

<template>
  <PluginSuiteShell suite-key="image-tools" :tools="TOOLS" default-tool-id="image-tools" :active="active" />
</template>
