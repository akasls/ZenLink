<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import type { Component } from 'vue';

const props = defineProps<{
  icon?: string;
}>();

/**
 * 常用一级分类实心图标 SVG Path 映射表（Material / FontAwesome 风格，24×24 实心填充）
 * 涵盖数据库内常见 pi-xxx、Lucide 与旧版 Element Plus 图标名
 */
const SOLID_PATHS: Record<string, string> = {
  folder: 'M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z',
  folderOpen: 'M20 6h-8l-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm0 12H4V8h16v10z',
  unlock: 'M12 17a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm6-9h-1V6a5 5 0 0 0-9.9-1h2.06A3 3 0 0 1 15 6v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2z',
  lock: 'M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zm-6 9a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm3-9H9V6a3 3 0 0 1 6 0v2z',
  play: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z',
  video: 'M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4z',
  wrench: 'M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z',
  settings: 'M19.14 12.94c.04-.31.06-.63.06-.94 0-.31-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.2 7.2 0 0 0-1.62-.94l-.36-2.54a.49.49 0 0 0-.48-.41h-3.84a.49.49 0 0 0-.48.41l-.36 2.54c-.59.24-1.13.56-1.62.94l-2.39-.96a.5.5 0 0 0-.61.22L2.71 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94 0 .31.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.12.22.37.3.61.22l2.39-.96c.49.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.48-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.24.08.49 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z',
  download: 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z',
  image: 'M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z',
  monitor: 'M21 3H3a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h7v2H8v2h8v-2h-2v-2h7a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z',
  send: 'M2.01 21L23 12 2.01 3 2 10l15 2-15 2z',
  star: 'M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z',
  heart: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
  bookmark: 'M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2z',
  book: 'M18 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM6 4h5v8l-2.5-1.5L6 12V4z',
  home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
  globe: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1a2 2 0 0 0 2 2v1.93zm6.9-2.54A1.99 1.99 0 0 0 16 16h-1v-3a1 1 0 0 0-1-1H8v-2h2a1 1 0 0 0 1-1V7h2a2 2 0 0 0 2-2v-.41a7.98 7.98 0 0 1 2.9 12.8z',
  code: 'M9.4 16.6L4.8 12l4.6-4.6L8 6l-6 6 6 6 1.4-1.4zm5.2 0l4.6-4.6-4.6-4.6L16 6l6 6-6 6-1.4-1.4z',
  cloud: 'M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.99 5.99 0 0 0 0 14a6 6 0 0 0 6 6h13a5 5 0 0 0 .35-9.96z',
  shield: 'M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z',
  tag: 'M21.41 11.58l-9-9C12.05 2.22 11.55 2 11 2H4a2 2 0 0 0-2 2v7c0 .55.22 1.05.59 1.42l9 9c.36.36.86.58 1.41.58s1.05-.22 1.41-.59l7-7c.37-.36.59-.86.59-1.41s-.23-1.06-.59-1.42zM5.5 7a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z',
  zap: 'M7 2v11h3v9l7-12h-4l4-8z',
  checkCircle: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z',
  sparkles: 'M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8L12 2z',
  music: 'M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z',
  palette: 'M12 2C6.49 2 2 6.49 2 12s4.49 10 10 10a2.5 2.5 0 0 0 2.5-2.5c0-.61-.23-1.2-.64-1.67a.52.52 0 0 1-.13-.33c0-.28.22-.5.5-.5H16c3.31 0 6-2.69 6-6 0-4.96-4.49-9-10-9zM6.5 12a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z',
  briefcase: 'M20 6h-4V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm-6 0h-4V4h4v2z',
  database: 'M12 3C7.58 3 4 4.79 4 7v10c0 2.21 3.58 4 8 4s8-1.79 8-4V7c0-2.21-3.58-4-8-4zm0 6c-3.87 0-6-1.26-6-2s2.13-2 6-2 6 1.26 6 2-2.13 2-6 2zm0 5c-3.87 0-6-1.26-6-2v-2.24c1.48.78 3.63 1.24 6 1.24s4.52-.46 6-1.24V12c0 .74-2.13 2-6 2z',
  shoppingBag: 'M18 6h-2a4 4 0 0 0-8 0H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm-6-2a2 2 0 0 1 2 2h-4a2 2 0 0 1 2-2z',
  mail: 'M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z',
  bell: 'M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4a1.5 1.5 0 0 0-3 0v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z',
  flag: 'M14.4 6L14 4H5v17h2v-7h5.6l.4 2h7V6z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
  users: 'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  graduationCap: 'M5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82zM12 3L1 9l11 6 9-4.91V17h2V9L12 3z',
  trophy: 'M19 5h-2V3H7v2H5a2 2 0 0 0-2 2v1c0 2.55 1.92 4.63 4.39 4.94A5.01 5.01 0 0 0 11 15.9V19H7v2h10v-2h-4v-3.1a5.01 5.01 0 0 0 3.61-2.96C19.08 12.63 21 10.55 21 8V7a2 2 0 0 0-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z',
  gift: 'M20 6h-2.18c.11-.31.18-.65.18-1a3 3 0 0 0-5.4-1.8L12 4l-.6-.8A3 3 0 0 0 6 5c0 .35.07.69.18 1H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm-5-2a1 1 0 1 1 0 2h-1V5a1 1 0 0 1 1-1zM9 4a1 1 0 0 1 1 1v1H9a1 1 0 1 1 0-2zm11 15H4v-2h16v2zm0-5H4V8h5.08L7 10.83 8.62 12 11 8.76l1-1.36 1 1.36L15.38 12 17 10.83 14.92 8H20v6z',
  smartphone: 'M17 1.01L7 1a2 2 0 0 0-2 2v18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V3a2 2 0 0 0-2-1.99zM17 19H7V5h10v14z',
  tablet: 'M21 4H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h18a2 2 0 0 0 1.99-2L23 6a2 2 0 0 0-2-2zm-2 14H5V6h14v12z',
  puzzle: 'M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v3.8h1.5a2.7 2.7 0 0 1 0 5.4H2V20a2 2 0 0 0 2 2h3.8v-1.5a2.7 2.7 0 0 1 5.4 0V22H17a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z',
  appWindow: 'M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 14H4V8h16v10z',
  package: 'M21 16.5c0 .38-.21.71-.53.88l-7.9 4.44a1 1 0 0 1-.98 0l-7.9-4.44A1 1 0 0 1 3 16.5v-9c0-.38.21-.71.53-.88l7.9-4.44a1 1 0 0 1 .98 0l7.9 4.44c.32.17.53.5.53.88v9zM12 4.15L6.04 7.5 12 10.85l5.96-3.35L12 4.15z',
};

const ICON_TO_SOLID_KEY: Record<string, keyof typeof SOLID_PATHS> = {
  // PrimeIcons
  'pi pi-folder': 'folder',
  'pi pi-folder-open': 'folderOpen',
  'pi pi-unlock': 'unlock',
  'pi pi-lock': 'lock',
  'pi pi-play': 'play',
  'pi pi-video': 'video',
  'pi pi-wrench': 'wrench',
  'pi pi-cog': 'settings',
  'pi pi-download': 'download',
  'pi pi-image': 'image',
  'pi pi-images': 'image',
  'pi pi-desktop': 'monitor',
  'pi pi-send': 'send',
  'pi pi-star': 'star',
  'pi pi-star-fill': 'star',
  'pi pi-heart': 'heart',
  'pi pi-bookmark': 'bookmark',
  'pi pi-book': 'book',
  'pi pi-home': 'home',
  'pi pi-globe': 'globe',
  'pi pi-code': 'code',
  'pi pi-cloud': 'cloud',
  'pi pi-shield': 'shield',
  'pi pi-tag': 'tag',
  'pi pi-tags': 'tag',
  'pi pi-bolt': 'zap',
  'pi pi-check': 'checkCircle',
  'pi pi-verified': 'checkCircle',
  'pi pi-sparkles': 'sparkles',
  'pi pi-music': 'music',
  'pi pi-palette': 'palette',
  'pi pi-briefcase': 'briefcase',
  'pi pi-database': 'database',
  'pi pi-server': 'database',
  'pi pi-shopping-bag': 'shoppingBag',
  'pi pi-shopping-cart': 'shoppingBag',
  'pi pi-envelope': 'mail',
  'pi pi-bell': 'bell',
  'pi pi-flag': 'flag',
  'pi pi-flag-fill': 'flag',
  'pi pi-user': 'user',
  'pi pi-users': 'users',
  'pi pi-graduation-cap': 'graduationCap',
  'pi pi-trophy': 'trophy',
  'pi pi-gift': 'gift',
  'pi pi-mobile': 'smartphone',
  'pi pi-box': 'package',

  // Lucide & Legacy Element Plus names
  Folder: 'folder',
  FolderOpen: 'folderOpen',
  Unlock: 'unlock',
  Lock: 'lock',
  PlayCircle: 'play',
  Play: 'play',
  VideoPlay: 'play',
  Video: 'video',
  Wrench: 'wrench',
  Tools: 'wrench',
  Settings: 'settings',
  Download: 'download',
  Image: 'image',
  Picture: 'image',
  Monitor: 'monitor',
  Send: 'send',
  Position: 'send',
  Star: 'star',
  Heart: 'heart',
  Bookmark: 'bookmark',
  BookOpen: 'book',
  Home: 'home',
  Globe: 'globe',
  Code: 'code',
  Cloud: 'cloud',
  Shield: 'shield',
  ShieldCheck: 'shield',
  Tag: 'tag',
  Tags: 'tag',
  Zap: 'zap',
  Check: 'checkCircle',
  CheckCircle2: 'checkCircle',
  Sparkles: 'sparkles',
  Music: 'music',
  Palette: 'palette',
  Briefcase: 'briefcase',
  Database: 'database',
  Server: 'database',
  ShoppingBag: 'shoppingBag',
  ShoppingCart: 'shoppingBag',
  Mail: 'mail',
  Bell: 'bell',
  Flag: 'flag',
  User: 'user',
  Users: 'users',
  GraduationCap: 'graduationCap',
  Trophy: 'trophy',
  Gift: 'gift',
  Smartphone: 'smartphone',
  Tablet: 'tablet',
  'pi pi-tablet': 'tablet',
  Puzzle: 'puzzle',
  AppWindow: 'appWindow',
  Package: 'package',
};

const solidPath = computed(() => {
  const key = (props.icon || '').trim();
  if (!key) return SOLID_PATHS.folder;
  const mapped = ICON_TO_SOLID_KEY[key];
  return mapped ? SOLID_PATHS[mapped] : null;
});

// 仅在命中非常见图标时按需动态加载 icon-map（避免 100+ 备用 Lucide 图标打进首屏 MainLayout 包）
const fallbackComp = shallowRef<Component | null>(null);
watch(
  [solidPath, () => props.icon],
  async ([path, iconName]) => {
    if (path) {
      fallbackComp.value = null;
      return;
    }
    const mod = await import('@/utils/icon-map');
    fallbackComp.value = mod.mapIcon(iconName || '');
  },
  { immediate: true }
);
</script>

<template>
  <svg
    v-if="solidPath"
    viewBox="0 0 24 24"
    fill="currentColor"
    class="inline-block shrink-0"
    aria-hidden="true"
  >
    <path :d="solidPath" />
  </svg>
  <!-- 非常见图标回退为实心圆角方底 + 反白字形，保持整体实心视觉统一 -->
  <span
    v-else
    class="inline-flex items-center justify-center rounded-[4px] bg-current shrink-0 p-[2px]"
    aria-hidden="true"
  >
    <component :is="fallbackComp" v-if="fallbackComp" class="w-full h-full text-background stroke-[2.2]" />
    <svg v-else viewBox="0 0 24 24" fill="currentColor" class="w-full h-full text-background">
      <path :d="SOLID_PATHS.folder" />
    </svg>
  </span>
</template>
