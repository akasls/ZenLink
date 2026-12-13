<script setup lang="ts">
import { computed } from 'vue';
import { useClockTick } from '@/composables/useClockTick';
import { getPluginById } from '@/plugins/registry';

const props = withDefaults(
  defineProps<{
    pluginId: string;
    size?: 'sm' | 'md' | 'lg';
  }>(),
  {
    size: 'lg',
  }
);

const { now } = useClockTick(false);
const todayNum = computed(() => now.value.getDate());
const todayWeekday = computed(() => ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.value.getDay()]);

const normalizedId = computed(() => {
  const map: Record<string, string> = {
    memo: 'quick-memo',
    admin: 'settings',
    drive: 'openlist',
    'clock-calendar': 'clock-calendar',
  };
  return map[props.pluginId] || props.pluginId;
});
const customPluginMeta = computed(() => getPluginById(props.pluginId));
const iconUid = `ic${Math.random().toString(36).slice(2, 7)}`;
</script>

<template>
  <span
    class="ios-app-icon relative inline-flex items-center justify-center overflow-hidden select-none shrink-0"
    :class="[
      size === 'sm'
        ? 'size-6 rounded-[7px]'
        : size === 'md'
          ? 'size-9 rounded-[10px]'
          : 'size-full rounded-[inherit]',
    ]"
  >
    <!-- 1. AI 助手: Deep Royal Indigo Orb + Glowing 4-Point AI Sparkle -->
    <svg v-if="normalizedId === 'ai'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-ai-bg`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#6366f1" />
          <stop offset="52%" stop-color="#3b82f6" />
          <stop offset="100%" stop-color="#1d4ed8" />
        </linearGradient>
        <radialGradient :id="`${iconUid}-ios-ai-glow`" cx="50%" cy="42%" r="48%">
          <stop offset="0%" stop-color="#a5f3fc" stop-opacity="0.7" />
          <stop offset="100%" stop-color="#3b82f6" stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-ai-bg)`" />
      <circle cx="32" cy="30" r="24" :fill="`url(#${iconUid}-ios-ai-glow)`" />
      <!-- Frosted glass ring -->
      <circle cx="32" cy="32" r="19" fill="white" fill-opacity="0.14" stroke="white" stroke-opacity="0.32" stroke-width="1.2" />
      <!-- Primary 4-point star -->
      <path
        d="M32 15C33.4 24.4 37.6 28.6 47 30C37.6 31.4 33.4 35.6 32 45C30.6 35.6 26.4 31.4 17 30C26.4 28.6 30.6 24.4 32 15Z"
        fill="white"
      />
      <!-- Secondary micro sparkle -->
      <path
        d="M46.5 16C47 19.2 48.3 20.5 51.5 21C48.3 21.5 47 22.8 46.5 26C46 22.8 44.7 21.5 41.5 21C44.7 20.5 46 19.2 46.5 16Z"
        fill="#bae6fd"
      />
      <circle cx="20" cy="44" r="2.2" fill="#e0f2fe" fill-opacity="0.9" />
    </svg>

    <!-- 2. 云盘文件 (OpenList): iCloud-Style Sky Gradient + Layered 3D Cloud & Drive -->
    <svg v-else-if="normalizedId === 'openlist'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-drive-bg`" x1="8" y1="2" x2="54" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="55%" stop-color="#0ea5e9" />
          <stop offset="100%" stop-color="#0369a1" />
        </linearGradient>
        <linearGradient :id="`${iconUid}-ios-drive-cloud`" x1="32" y1="16" x2="32" y2="47" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="100%" stop-color="#e0f2fe" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-drive-bg)`" />
      <!-- Soft back folder hint -->
      <rect x="14" y="18" width="36" height="24" rx="7" fill="white" fill-opacity="0.22" />
      <!-- Layered 3D Cloud -->
      <path
        d="M21 46H44.5C49.75 46 54 41.75 54 36.5C54 31.65 50.35 27.65 45.65 27.07C44.2 21.3 38.98 17 32.75 17C25.55 17 19.7 22.7 19.45 29.85C15.25 30.65 12 34.35 12 38.8C12 42.8 15.2 46 19.2 46H21Z"
        :fill="`url(#${iconUid}-ios-drive-cloud)`"
      />
      <!-- Subtle drive indicator bar -->
      <rect x="25" y="38.5" width="14" height="3" rx="1.5" fill="#0ea5e9" fill-opacity="0.45" />
    </svg>

    <!-- 3. 图床管理: Authentic Apple Photos Multi-Petal Color Pinwheel on Crisp White -->
    <svg v-else-if="normalizedId === 'imgbed'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <rect width="64" height="64" fill="#ffffff" />
      <g style="mix-blend-mode: multiply">
        <rect x="26.5" y="9" width="11" height="21" rx="5.5" fill="#f97316" fill-opacity="0.88" />
        <rect x="26.5" y="9" width="11" height="21" rx="5.5" fill="#facc15" fill-opacity="0.88" transform="rotate(45 32 32)" />
        <rect x="26.5" y="9" width="11" height="21" rx="5.5" fill="#22c55e" fill-opacity="0.86" transform="rotate(90 32 32)" />
        <rect x="26.5" y="9" width="11" height="21" rx="5.5" fill="#06b6d4" fill-opacity="0.86" transform="rotate(135 32 32)" />
        <rect x="26.5" y="9" width="11" height="21" rx="5.5" fill="#3b82f6" fill-opacity="0.88" transform="rotate(180 32 32)" />
        <rect x="26.5" y="9" width="11" height="21" rx="5.5" fill="#8b5cf6" fill-opacity="0.88" transform="rotate(225 32 32)" />
        <rect x="26.5" y="9" width="11" height="21" rx="5.5" fill="#ec4899" fill-opacity="0.88" transform="rotate(270 32 32)" />
        <rect x="26.5" y="9" width="11" height="21" rx="5.5" fill="#ef4444" fill-opacity="0.88" transform="rotate(315 32 32)" />
      </g>
    </svg>

    <!-- 4. 云剪贴板: Fresh Mint-Teal Gradient + Layered Clipboard Sheet & Metallic Clip -->
    <svg v-else-if="normalizedId === 'clipboard'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-clip-bg`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#2dd4bf" />
          <stop offset="55%" stop-color="#14b8a6" />
          <stop offset="100%" stop-color="#0f766e" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-clip-bg)`" />
      <!-- Back sheet -->
      <rect x="16" y="16" width="32" height="38" rx="7" fill="white" fill-opacity="0.96" />
      <!-- Top metallic clip -->
      <rect x="23" y="11" width="18" height="8" rx="4" fill="#0f766e" />
      <rect x="25.5" y="13" width="13" height="4" rx="2" fill="#99f6e4" />
      <!-- Crisp content lines -->
      <rect x="22" y="27" width="20" height="3.2" rx="1.6" fill="#14b8a6" fill-opacity="0.7" />
      <rect x="22" y="34" width="15" height="3.2" rx="1.6" fill="#94a3b8" fill-opacity="0.55" />
      <rect x="22" y="41" width="18" height="3.2" rx="1.6" fill="#94a3b8" fill-opacity="0.45" />
    </svg>

    <!-- 5. 代码片段: Authentic macOS Terminal Obsidian Card + Traffic Lights + Emerald Prompt -->
    <svg v-else-if="normalizedId === 'snippets'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-term-bg`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#334155" />
          <stop offset="100%" stop-color="#0f172a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-term-bg)`" />
      <!-- Inner window frame -->
      <rect x="9" y="11" width="46" height="42" rx="8" fill="#0b1120" stroke="white" stroke-opacity="0.14" stroke-width="1.2" />
      <!-- macOS traffic lights -->
      <circle cx="16.5" cy="18" r="2.2" fill="#fb7185" />
      <circle cx="23.5" cy="18" r="2.2" fill="#fbbf24" />
      <circle cx="30.5" cy="18" r="2.2" fill="#34d399" />
      <!-- Prompt >_ -->
      <path d="M17 31L24.5 36.5L17 42" stroke="#34d399" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
      <rect x="29" y="39.5" width="13" height="3.4" rx="1.7" fill="#e2e8f0" />
    </svg>

    <!-- 6. 轻量计算器: Authentic iOS Calculator (Dark Charcoal + 4 Keys with Apple Orange '=') -->
    <svg v-else-if="normalizedId === 'calculator'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <rect width="64" height="64" fill="#1c1c1e" />
      <!-- Top display strip -->
      <rect x="11" y="10" width="42" height="11" rx="4" fill="#2c2c2e" />
      <circle cx="46" cy="15.5" r="2" fill="#ff9f0a" />
      <!-- 4 tactile iOS keys -->
      <circle cx="21" cy="33" r="8.5" fill="#3a3a3c" />
      <path d="M17.5 33H24.5M21 29.5V36.5" stroke="white" stroke-width="2.4" stroke-linecap="round" />
      <circle cx="43" cy="33" r="8.5" fill="#3a3a3c" />
      <path d="M39.5 33H46.5" stroke="white" stroke-width="2.4" stroke-linecap="round" />
      <circle cx="21" cy="51" r="8.5" fill="#3a3a3c" />
      <path d="M18.2 48.2L23.8 53.8M23.8 48.2L18.2 53.8" stroke="white" stroke-width="2.2" stroke-linecap="round" />
      <circle cx="43" cy="51" r="8.5" fill="#ff9f0a" />
      <path d="M39.2 49.2H46.8M39.2 53.2H46.8" stroke="white" stroke-width="2.4" stroke-linecap="round" />
    </svg>

    <!-- 7. 系统设置: Authentic iOS Brushed Metallic Silver Gear -->
    <svg v-else-if="normalizedId === 'settings'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-set-bg`" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#e5e7eb" />
          <stop offset="50%" stop-color="#cbd5e1" />
          <stop offset="100%" stop-color="#94a3b8" />
        </linearGradient>
        <linearGradient :id="`${iconUid}-ios-set-ring`" x1="16" y1="16" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#475569" />
          <stop offset="100%" stop-color="#1e293b" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-set-bg)`" />
      <!-- Precision gear teeth -->
      <g :fill="`url(#${iconUid}-ios-set-ring)`">
        <rect x="29" y="8" width="6" height="48" rx="2.5" />
        <rect x="29" y="8" width="6" height="48" rx="2.5" transform="rotate(30 32 32)" />
        <rect x="29" y="8" width="6" height="48" rx="2.5" transform="rotate(60 32 32)" />
        <rect x="29" y="8" width="6" height="48" rx="2.5" transform="rotate(90 32 32)" />
        <rect x="29" y="8" width="6" height="48" rx="2.5" transform="rotate(120 32 32)" />
        <rect x="29" y="8" width="6" height="48" rx="2.5" transform="rotate(150 32 32)" />
      </g>
      <circle cx="32" cy="32" r="17" fill="#334155" />
      <circle cx="32" cy="32" r="12" fill="#e2e8f0" />
      <circle cx="32" cy="32" r="6.5" fill="#475569" />
      <circle cx="32" cy="32" r="3.2" fill="#cbd5e1" />
    </svg>

    <!-- 8. 天气: Authentic iOS Weather Sky Blue + Glowing Golden Sun + Frosted Cloud -->
    <svg v-else-if="normalizedId === 'weather'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-wea-bg`" x1="12" y1="0" x2="52" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="55%" stop-color="#2563eb" />
          <stop offset="100%" stop-color="#1d4ed8" />
        </linearGradient>
        <linearGradient :id="`${iconUid}-ios-wea-sun`" x1="22" y1="12" x2="40" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fde047" />
          <stop offset="100%" stop-color="#f59e0b" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-wea-bg)`" />
      <circle cx="39" cy="24" r="11" :fill="`url(#${iconUid}-ios-wea-sun)`" />
      <path
        d="M19.5 47H45C49.4 47 53 43.4 53 39C53 34.9 49.9 31.5 45.9 31.05C44.5 26.2 40 22.6 34.7 22.6C28.4 22.6 23.3 27.6 23.1 33.8C19.6 34.5 17 37.6 17 41.3C17 44.5 18.2 47 19.5 47Z"
        fill="white"
        fill-opacity="0.96"
      />
    </svg>

    <!-- 9. 备忘录: Authentic Apple Notes (Warm Amber Top + White Ruled Notepad) -->
    <svg v-else-if="normalizedId === 'quick-memo'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <rect width="64" height="64" fill="#ffffff" />
      <defs>
        <linearGradient :id="`${iconUid}-ios-memo-top`" x1="0" y1="0" x2="64" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fbbf24" />
          <stop offset="100%" stop-color="#f59e0b" />
        </linearGradient>
      </defs>
      <rect width="64" height="19" :fill="`url(#${iconUid}-ios-memo-top)`" />
      <line x1="0" y1="19.5" x2="64" y2="19.5" stroke="#d97706" stroke-opacity="0.25" stroke-width="1" />
      <line x1="10" y1="31" x2="54" y2="31" stroke="#cbd5e1" stroke-width="2.2" stroke-linecap="round" />
      <line x1="10" y1="42" x2="54" y2="42" stroke="#cbd5e1" stroke-width="2.2" stroke-linecap="round" />
      <line x1="10" y1="53" x2="40" y2="53" stroke="#cbd5e1" stroke-width="2.2" stroke-linecap="round" />
    </svg>

    <!-- 10. 日历待办: Authentic Live iOS Calendar (Coral-Red Header + Live Date Number) -->
    <span
      v-else-if="normalizedId === 'clock-calendar'"
      class="size-full bg-white flex flex-col overflow-hidden"
    >
      <span
        class="w-full flex items-center justify-center text-white font-bold leading-none shrink-0"
        :class="size === 'sm' ? 'h-2 text-[6px]' : size === 'md' ? 'h-3 text-[7px]' : 'h-[30%] text-[10px] tracking-wide'"
        style="background: linear-gradient(135deg, #f43f5e 0%, #ef4444 100%)"
      >
        {{ size === 'sm' ? '' : todayWeekday }}
      </span>
      <span
        class="flex-1 flex items-center justify-center font-bold tabular-nums text-zinc-900 leading-none"
        :class="size === 'sm' ? 'text-[10px]' : size === 'md' ? 'text-sm' : 'text-[1.65rem]'"
      >
        {{ todayNum }}
      </span>
    </span>

    <!-- 11. 倒数日: Royal Starry Blue + Sleek Countdown Calendar Badge -->
    <svg v-else-if="normalizedId === 'countdown'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-cd-bg`" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#3b82f6" />
          <stop offset="55%" stop-color="#2563eb" />
          <stop offset="100%" stop-color="#1e3a8a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-cd-bg)`" />
      <rect x="13" y="15" width="38" height="36" rx="9" fill="white" fill-opacity="0.96" />
      <path d="M13 24C13 19.03 17.03 15 22 15H42C46.97 15 51 19.03 51 24V26H13V24Z" fill="#60a5fa" />
      <rect x="21" y="10" width="4.5" height="9" rx="2.25" fill="#e0f2fe" />
      <rect x="38.5" y="10" width="4.5" height="9" rx="2.25" fill="#e0f2fe" />
      <circle cx="32" cy="38.5" r="8.5" fill="#eff6ff" stroke="#2563eb" stroke-width="2.5" />
      <path d="M32 34.5V38.5L35 40.5" stroke="#2563eb" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 12. 在线笔记: Lush Emerald Gradient + Layered Book & Bookmark Ribbon -->
    <svg v-else-if="normalizedId === 'notes'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-notes-bg`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#34d399" />
          <stop offset="55%" stop-color="#10b981" />
          <stop offset="100%" stop-color="#047857" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-notes-bg)`" />
      <rect x="15" y="12" width="34" height="40" rx="7" fill="white" fill-opacity="0.96" />
      <path d="M37 12H43V24L40 21.5L37 24V12Z" fill="#f59e0b" />
      <rect x="21" y="24" width="13" height="3.2" rx="1.6" fill="#059669" />
      <rect x="21" y="32" width="22" height="3" rx="1.5" fill="#94a3b8" fill-opacity="0.6" />
      <rect x="21" y="39" width="17" height="3" rx="1.5" fill="#94a3b8" fill-opacity="0.5" />
    </svg>

    <!-- 13. 待办提醒: Authentic Apple Reminders (Crisp White + 3 Colorful Bullet Dots & Lines) -->
    <svg v-else-if="normalizedId === 'reminders'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <rect width="64" height="64" fill="#ffffff" />
      <circle cx="17" cy="20" r="4.5" fill="#3b82f6" />
      <rect x="27" y="18" width="25" height="4" rx="2" fill="#cbd5e1" />
      <circle cx="17" cy="32" r="4.5" fill="#ef4444" />
      <rect x="27" y="30" width="25" height="4" rx="2" fill="#cbd5e1" />
      <circle cx="17" cy="44" r="4.5" fill="#f59e0b" />
      <rect x="27" y="42" width="20" height="4" rx="2" fill="#cbd5e1" />
    </svg>

    <!-- 14. 番茄专注: Vibrant Coral-Red Gradient + Sculpted Tomato Timer -->
    <svg v-else-if="normalizedId === 'pomodoro'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-pomo-bg`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fb7185" />
          <stop offset="55%" stop-color="#f43f5e" />
          <stop offset="100%" stop-color="#be123c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-pomo-bg)`" />
      <circle cx="32" cy="35" r="16" fill="white" fill-opacity="0.96" />
      <path d="M32 16C35 12 40 12 41 15C38 17 34 17.5 32 19C30 17.5 26 17 23 15C24 12 29 12 32 16Z" fill="#4ade80" />
      <path d="M32 25V35L39 39" stroke="#e11d48" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 15. 世界时钟: Authentic iOS Clock (Obsidian Frame + White Dial + Orange Second Hand) -->
    <svg v-else-if="normalizedId === 'world-clock'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <rect width="64" height="64" fill="#18181b" />
      <circle cx="32" cy="32" r="23" fill="#ffffff" />
      <circle cx="32" cy="14" r="1.5" fill="#71717a" />
      <circle cx="32" cy="50" r="1.5" fill="#71717a" />
      <circle cx="14" cy="32" r="1.5" fill="#71717a" />
      <circle cx="50" cy="32" r="1.5" fill="#71717a" />
      <path d="M32 32V20" stroke="#18181b" stroke-width="3" stroke-linecap="round" />
      <path d="M32 32L42 36" stroke="#18181b" stroke-width="2.4" stroke-linecap="round" />
      <path d="M32 35L23 23" stroke="#f97316" stroke-width="1.6" stroke-linecap="round" />
      <circle cx="32" cy="32" r="2.6" fill="#f97316" />
    </svg>

    <!-- 16. 插件中心: App Store Indigo-Violet Gradient + Layered Blocks -->
    <svg v-else-if="normalizedId === 'plugins'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-plug-bg`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#818cf8" />
          <stop offset="55%" stop-color="#6366f1" />
          <stop offset="100%" stop-color="#4338ca" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-plug-bg)`" />
      <rect x="13" y="13" width="16" height="16" rx="4.5" fill="white" fill-opacity="0.96" />
      <rect x="35" y="13" width="16" height="16" rx="4.5" fill="white" fill-opacity="0.55" />
      <rect x="13" y="35" width="16" height="16" rx="4.5" fill="white" fill-opacity="0.72" />
      <rect x="35" y="35" width="16" height="16" rx="8" fill="#fde047" />
    </svg>

    <!-- 17. 壁纸中心: Lush Sunset Violet Gradient + Crisp Landscape -->
    <svg v-else-if="normalizedId === 'wallpapers'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-wall-bg`" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#f472b6" />
          <stop offset="52%" stop-color="#c084fc" />
          <stop offset="100%" stop-color="#4f46e5" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-wall-bg)`" />
      <circle cx="43" cy="21" r="7" fill="#fef08a" />
      <path d="M0 49L21 28L37 44L47 34L64 51V64H0V49Z" fill="white" fill-opacity="0.92" />
    </svg>

    <!-- 18. 桌面时钟: Sleek Dark Indigo Digital Time Badge -->
    <svg v-else-if="normalizedId === 'desktop-clock'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-dclock-bg`" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#334155" />
          <stop offset="100%" stop-color="#0f172a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-dclock-bg)`" />
      <rect x="9" y="17" width="46" height="30" rx="8" fill="white" fill-opacity="0.1" stroke="white" stroke-opacity="0.22" stroke-width="1.2" />
      <text x="32" y="37" text-anchor="middle" fill="white" font-size="16" font-weight="700" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">09:41</text>
    </svg>

    <!-- 19. 聚合搜索: Apple Spotlight Sky-Blue Magnifying Glass -->
    <svg v-else-if="normalizedId === 'desktop-search'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ios-dsearch-bg`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#60a5fa" />
          <stop offset="55%" stop-color="#3b82f6" />
          <stop offset="100%" stop-color="#1d4ed8" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ios-dsearch-bg)`" />
      <circle cx="29" cy="29" r="13" fill="white" fill-opacity="0.18" stroke="white" stroke-width="4.2" />
      <path d="M39 39L49 49" stroke="white" stroke-width="4.6" stroke-linecap="round" />
    </svg>

    <!-- 20. 习惯打卡: Apple Fitness Inspired Concentric Rings -->
    <svg v-else-if="normalizedId === 'habits'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-habits`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#0f172a" />
          <stop offset="100%" stop-color="#020617" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-habits)`" />
      <circle cx="32" cy="32" r="21" stroke="#10b981" stroke-opacity="0.22" stroke-width="5.5" />
      <path d="M32 11 A21 21 0 1 1 13.8 42.5" stroke="#34d399" stroke-width="5.5" stroke-linecap="round" />
      <circle cx="32" cy="32" r="13.5" stroke="#38bdf8" stroke-opacity="0.22" stroke-width="5" />
      <path d="M32 18.5 A13.5 13.5 0 1 1 20.5 39" stroke="#38bdf8" stroke-width="5" stroke-linecap="round" />
      <path d="M26.5 32.5L30.2 36.2L37.8 28.4" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 21. 专注白噪: Acoustic Wave Indigo-Sky Orb -->
    <svg v-else-if="normalizedId === 'ambience'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-amb`" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="52%" stop-color="#6366f1" />
          <stop offset="100%" stop-color="#312e81" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-amb)`" />
      <rect x="14" y="27" width="4.5" height="10" rx="2.25" fill="white" fill-opacity="0.8" />
      <rect x="22" y="20" width="4.5" height="24" rx="2.25" fill="white" />
      <rect x="30" y="14" width="4.5" height="36" rx="2.25" fill="white" />
      <rect x="38" y="21" width="4.5" height="22" rx="2.25" fill="white" />
      <rect x="46" y="26" width="4.5" height="12" rx="2.25" fill="white" fill-opacity="0.8" />
    </svg>

    <!-- 22. 单位汇率: Warm Amber Bidirectional Exchange -->
    <svg v-else-if="normalizedId === 'converter'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-conv`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fbbf24" />
          <stop offset="55%" stop-color="#f97316" />
          <stop offset="100%" stop-color="#c2410c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-conv)`" />
      <path d="M18 24H44M44 24L37 17M44 24L37 31" stroke="white" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M46 40H20M20 40L27 33M20 40L27 47" stroke="white" stroke-opacity="0.92" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 23. 开发工具箱: Crisp Indigo Code Braces -->
    <svg v-else-if="normalizedId === 'devtools'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-dev`" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#6366f1" />
          <stop offset="55%" stop-color="#4f46e5" />
          <stop offset="100%" stop-color="#1e1b4b" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-dev)`" />
      <path d="M23 19C19.5 19 18 21 18 24.5V28C18 30.2 16.5 32 14.5 32C16.5 32 18 33.8 18 36V39.5C18 43 19.5 45 23 45" stroke="white" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M41 19C44.5 19 46 21 46 24.5V28C46 30.2 47.5 32 49.5 32C47.5 32 46 33.8 46 36V39.5C46 43 44.5 45 41 45" stroke="white" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="27.5" cy="32" r="2.2" fill="#a5f3fc" />
      <circle cx="36.5" cy="32" r="2.2" fill="#a5f3fc" />
    </svg>

    <!-- 24. 极简记账: Apple Wallet Layered Cards -->
    <svg v-else-if="normalizedId === 'ledger'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-led`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#f472b6" />
          <stop offset="55%" stop-color="#ec4899" />
          <stop offset="100%" stop-color="#be185d" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-led)`" />
      <rect x="13" y="16" width="38" height="24" rx="6" fill="#38bdf8" />
      <rect x="13" y="22" width="38" height="24" rx="6" fill="#fbbf24" />
      <rect x="11" y="28" width="42" height="22" rx="7" fill="white" />
      <path d="M26 28C27.5 31.5 36.5 31.5 38 28" stroke="#ec4899" stroke-width="2.5" stroke-linecap="round" />
    </svg>

    <!-- 26. 正念呼吸: Apple Watch Breathe Lotus Petals -->
    <svg v-else-if="normalizedId === 'breathe'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-breathe`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#0f766e" />
          <stop offset="100%" stop-color="#0f172a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-breathe)`" />
      <g transform="translate(32 32)">
        <circle cx="0" cy="-10" r="11" fill="#2dd4bf" fill-opacity="0.4" />
        <circle cx="0" cy="-10" r="11" fill="#2dd4bf" fill-opacity="0.4" transform="rotate(60)" />
        <circle cx="0" cy="-10" r="11" fill="#2dd4bf" fill-opacity="0.4" transform="rotate(120)" />
        <circle cx="0" cy="-10" r="11" fill="#2dd4bf" fill-opacity="0.4" transform="rotate(180)" />
        <circle cx="0" cy="-10" r="11" fill="#2dd4bf" fill-opacity="0.4" transform="rotate(240)" />
        <circle cx="0" cy="-10" r="11" fill="#2dd4bf" fill-opacity="0.4" transform="rotate(300)" />
      </g>
    </svg>

    <!-- 27. 时光进度: Violet Hourglass & Progress Ring -->
    <svg v-else-if="normalizedId === 'life-progress'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-life`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#a78bfa" />
          <stop offset="55%" stop-color="#7c3aed" />
          <stop offset="100%" stop-color="#4c1d95" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-life)`" />
      <path d="M20 15H44M20 49H44" stroke="white" stroke-width="3.6" stroke-linecap="round" />
      <path d="M23 15V22C23 27 32 30 32 32C32 34 23 37 23 42V49H41V42C41 37 32 34 32 32C32 30 41 27 41 22V15" stroke="white" stroke-width="2.8" stroke-linejoin="round" fill="white" fill-opacity="0.16" />
      <path d="M26 45H38L32 38Z" fill="#fde047" />
    </svg>

    <!-- 28. 文本工坊: Crisp Sky Diff Columns -->
    <svg v-else-if="normalizedId === 'text-studio'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-text`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="55%" stop-color="#0284c7" />
          <stop offset="100%" stop-color="#075985" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-text)`" />
      <rect x="13" y="15" width="38" height="34" rx="7" fill="white" fill-opacity="0.16" stroke="white" stroke-opacity="0.3" stroke-width="1.4" />
      <rect x="19" y="22" width="18" height="4" rx="2" fill="white" />
      <rect x="19" y="30" width="26" height="4" rx="2" fill="#86efac" />
      <rect x="19" y="38" width="21" height="4" rx="2" fill="#fda4af" />
    </svg>

    <!-- 29. 灵感画板: Freeform Warm Orange Fluid Stroke -->
    <svg v-else-if="normalizedId === 'sketchpad'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-sketch`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fb923c" />
          <stop offset="55%" stop-color="#f97316" />
          <stop offset="100%" stop-color="#c2410c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-sketch)`" />
      <path d="M16 44C20 26 28 20 33 30C38 40 44 26 48 18" stroke="white" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="48" cy="18" r="3.5" fill="#fef08a" />
    </svg>

    <!-- 30. 调色工坊: Vibrant iOS Color Spectrum Wheel -->
    <svg v-else-if="normalizedId === 'color-studio'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-cstudio`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#f472b6" />
          <stop offset="50%" stop-color="#8b5cf6" />
          <stop offset="100%" stop-color="#3b82f6" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-cstudio)`" />
      <circle cx="32" cy="32" r="19" fill="white" fill-opacity="0.18" />
      <circle cx="25" cy="27" r="7" fill="#fbbf24" />
      <circle cx="39" cy="27" r="7" fill="#34d399" />
      <circle cx="32" cy="39" r="7" fill="#f43f5e" />
    </svg>

    <!-- 31. Markdown 工坊: Crisp Slate M↓ Document -->
    <svg v-else-if="normalizedId === 'markdown-studio'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-mdstudio`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#475569" />
          <stop offset="100%" stop-color="#0f172a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-mdstudio)`" />
      <rect x="11" y="17" width="42" height="30" rx="6" stroke="white" stroke-width="2.6" fill="white" fill-opacity="0.08" />
      <path d="M18 39V25L24.5 32.5L31 25V39" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M41.5 25V38M41.5 38L37 33.5M41.5 38L46 33.5" stroke="#38bdf8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 32. 幸运决策: Vibrant 4-Slice Fortune Wheel -->
    <svg v-else-if="normalizedId === 'decision-wheel'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-wheel`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fb7185" />
          <stop offset="100%" stop-color="#be123c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-wheel)`" />
      <circle cx="32" cy="33" r="19" fill="white" fill-opacity="0.2" stroke="white" stroke-width="2.2" />
      <path d="M32 14 A19 19 0 0 1 51 33 L32 33 Z" fill="#fde047" />
      <path d="M51 33 A19 19 0 0 1 32 52 L32 33 Z" fill="#38bdf8" />
      <path d="M32 52 A19 19 0 0 1 13 33 L32 33 Z" fill="#34d399" />
      <path d="M13 33 A19 19 0 0 1 32 14 L32 33 Z" fill="#f43f5e" />
      <circle cx="32" cy="33" r="5" fill="white" />
      <path d="M32 9L28 16H36L32 9Z" fill="white" />
    </svg>

    <!-- 33. Cron 与状态码: Teal Precision Cron Dial -->
    <svg v-else-if="normalizedId === 'cron-lab'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-cron`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#2dd4bf" />
          <stop offset="100%" stop-color="#0f766e" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-cron)`" />
      <circle cx="32" cy="34" r="18" stroke="white" stroke-width="3" fill="white" fill-opacity="0.14" />
      <path d="M26 12H38M32 12V16" stroke="white" stroke-width="3" stroke-linecap="round" />
      <path d="M32 34V24M32 34L40 38" stroke="white" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 34. 护眼夜览: Warm Sunset Night Shift Eye -->
    <svg v-else-if="normalizedId === 'eye-care'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-eyecare`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fbbf24" />
          <stop offset="55%" stop-color="#f97316" />
          <stop offset="100%" stop-color="#b45309" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-eyecare)`" />
      <path d="M12 32C16.5 23 23.5 19 32 19C40.5 19 47.5 23 52 32C47.5 41 40.5 45 32 45C23.5 45 16.5 41 12 32Z" stroke="white" stroke-width="3.2" fill="white" fill-opacity="0.16" />
      <circle cx="32" cy="32" r="7" fill="white" />
      <circle cx="34.5" cy="30" r="2.2" fill="#f97316" />
    </svg>

    <!-- 35. 密码安全实验室: Emerald Security Shield & Keyhole -->
    <svg v-else-if="normalizedId === 'pass-audit'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-passaudit`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#34d399" />
          <stop offset="100%" stop-color="#047857" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-passaudit)`" />
      <path d="M32 13L48 19V31C48 41.5 41 48.5 32 52C23 48.5 16 41.5 16 31V19L32 13Z" stroke="white" stroke-width="3" fill="white" fill-opacity="0.18" stroke-linejoin="round" />
      <path d="M25.5 32.5L30 37L39 27.5" stroke="white" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 36. 本地图片工坊: Sky Photo Frame & Compress Arrow -->
    <svg v-else-if="normalizedId === 'image-tools'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-imgtools`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#1d4ed8" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-imgtools)`" />
      <rect x="13" y="15" width="38" height="34" rx="7" stroke="white" stroke-width="2.8" fill="white" fill-opacity="0.14" />
      <circle cx="24" cy="25" r="3.5" fill="#fde047" />
      <path d="M16 44L27 33L35 41L41 35L49 44" stroke="white" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 37. 极简看板: Apple Blue 3-Column Kanban -->
    <svg v-else-if="normalizedId === 'kanban'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-kanban`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#60a5fa" />
          <stop offset="100%" stop-color="#1d4ed8" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-kanban)`" />
      <rect x="12" y="15" width="11" height="34" rx="4" fill="white" fill-opacity="0.92" />
      <rect x="26.5" y="15" width="11" height="24" rx="4" fill="white" fill-opacity="0.92" />
      <rect x="41" y="15" width="11" height="17" rx="4" fill="#86efac" />
    </svg>

    <!-- 38. 键速实验室: Indigo Mechanical Keycap Grid -->
    <svg v-else-if="normalizedId === 'typing-lab'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-typing`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#818cf8" />
          <stop offset="100%" stop-color="#3730a3" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-typing)`" />
      <rect x="11" y="18" width="42" height="28" rx="6" stroke="white" stroke-width="2.4" fill="white" fill-opacity="0.14" />
      <rect x="16" y="23" width="6" height="5" rx="1.5" fill="white" />
      <rect x="24" y="23" width="6" height="5" rx="1.5" fill="white" />
      <rect x="32" y="23" width="6" height="5" rx="1.5" fill="#fde047" />
      <rect x="40" y="23" width="8" height="5" rx="1.5" fill="white" />
      <rect x="16" y="31" width="8" height="5" rx="1.5" fill="white" />
      <rect x="26" y="31" width="12" height="5" rx="1.5" fill="white" />
      <rect x="40" y="31" width="8" height="5" rx="1.5" fill="white" />
      <rect x="21" y="39" width="22" height="3.5" rx="1.75" fill="white" fill-opacity="0.85" />
    </svg>

    <!-- 39. 秒表计时: Apple Clock Orange Precision Stopwatch -->
    <svg v-else-if="normalizedId === 'stopwatch-timer'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-swtimer`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fb923c" />
          <stop offset="100%" stop-color="#c2410c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-swtimer)`" />
      <circle cx="32" cy="34" r="18" stroke="white" stroke-width="3" fill="white" fill-opacity="0.14" />
      <path d="M27 11H37M32 11V16M45 20L49 16" stroke="white" stroke-width="3" stroke-linecap="round" />
      <path d="M32 34L40 24" stroke="#fde047" stroke-width="3.2" stroke-linecap="round" />
      <circle cx="32" cy="34" r="2.6" fill="white" />
    </svg>

    <!-- 40. 饮水与健康: Crystal Water Drop -->
    <svg v-else-if="normalizedId === 'water-health'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-water`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#0369a1" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-water)`" />
      <path d="M32 13C32 13 17 29.5 17 39C17 47.3 23.7 53 32 53C40.3 53 47 47.3 47 39C47 29.5 32 13 32 13Z" fill="white" fill-opacity="0.92" />
      <path d="M25 40C25 44 28 47 32 47" stroke="#0284c7" stroke-width="2.8" stroke-linecap="round" opacity="0.6" />
    </svg>

    <!-- 41. 数据表格工坊: Emerald Structured Table Matrix -->
    <svg v-else-if="normalizedId === 'data-viewer'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-dataview`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#34d399" />
          <stop offset="100%" stop-color="#059669" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-dataview)`" />
      <rect x="12" y="14" width="40" height="36" rx="6" stroke="white" stroke-width="2.6" fill="white" fill-opacity="0.14" />
      <path d="M12 24H52M12 34H52M26 24V50M39 24V50" stroke="white" stroke-width="2.2" />
    </svg>

    <!-- 42. 加密与哈希: Titanium Vault Padlock -->
    <svg v-else-if="normalizedId === 'crypto-vault'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-cryptov`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#475569" />
          <stop offset="100%" stop-color="#0f172a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-cryptov)`" />
      <path d="M22 29V23C22 17.5 26.5 13 32 13C37.5 13 42 17.5 42 23V29" stroke="white" stroke-width="3.4" stroke-linecap="round" />
      <rect x="16" y="28" width="32" height="23" rx="6" fill="white" fill-opacity="0.92" />
      <circle cx="32" cy="38" r="3" fill="#0f172a" />
      <path d="M32 40V45" stroke="#0f172a" stroke-width="2.6" stroke-linecap="round" />
    </svg>

    <!-- 43. 闪卡记忆: Violet Stacked Study Flashcards -->
    <svg v-else-if="normalizedId === 'flashcards'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-flashc`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#a78bfa" />
          <stop offset="100%" stop-color="#5b21b6" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-flashc)`" />
      <rect x="17" y="14" width="34" height="24" rx="5" fill="white" fill-opacity="0.35" transform="rotate(6 34 26)" />
      <rect x="13" y="21" width="36" height="27" rx="6" fill="white" fill-opacity="0.94" />
      <rect x="20" y="29" width="22" height="3.5" rx="1.75" fill="#7c3aed" />
      <rect x="20" y="36" width="14" height="3.5" rx="1.75" fill="#c4b5fd" />
    </svg>

    <!-- 44. 网络与子网: Ocean Blue Network Nodes -->
    <svg v-else-if="normalizedId === 'ip-subnet'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-subnet`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#075985" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-subnet)`" />
      <path d="M32 22V32M32 32H19V42M32 32H45V42" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
      <rect x="25" y="13" width="14" height="10" rx="3.5" fill="white" />
      <rect x="12" y="41" width="14" height="10" rx="3.5" fill="#a5f3fc" />
      <rect x="38" y="41" width="14" height="10" rx="3.5" fill="#a5f3fc" />
    </svg>

    <!-- 45. 理财与房贷: Amber Gold Growth Chart -->
    <svg v-else-if="normalizedId === 'finance-calc'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-finance`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#facc15" />
          <stop offset="100%" stop-color="#b45309" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-finance)`" />
      <rect x="14" y="37" width="7" height="14" rx="3" fill="white" fill-opacity="0.7" />
      <rect x="25" y="29" width="7" height="22" rx="3" fill="white" fill-opacity="0.85" />
      <rect x="36" y="22" width="7" height="29" rx="3" fill="white" />
      <path d="M15 26L27 19L35 23L49 13M49 13H42M49 13V20" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 46. 毛玻璃与阴影: Cyan Frosted Layered Glass Squares -->
    <svg v-else-if="normalizedId === 'css-lab'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-csslab`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#22d3ee" />
          <stop offset="55%" stop-color="#3b82f6" />
          <stop offset="100%" stop-color="#6366f1" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-csslab)`" />
      <rect x="23" y="13" width="28" height="28" rx="8" fill="white" fill-opacity="0.32" />
      <rect x="13" y="23" width="28" height="28" rx="8" fill="white" fill-opacity="0.72" stroke="white" stroke-width="2" />
    </svg>

    <!-- 47. 日期推算: Coral Red Calendar Range -->
    <svg v-else-if="normalizedId === 'date-calc'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-datec`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#f87171" />
          <stop offset="100%" stop-color="#b91c1c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-datec)`" />
      <rect x="13" y="16" width="38" height="34" rx="6" fill="white" fill-opacity="0.94" />
      <path d="M13 22C13 18.7 15.7 16 19 16H45C48.3 16 51 18.7 51 22V25H13V22Z" fill="#dc2626" />
      <path d="M22 36H42M42 36L36 30M42 36L36 42" stroke="#dc2626" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 48. 节拍与钢琴: Apple Music Pink Double Note -->
    <svg v-else-if="normalizedId === 'metronome'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-metro`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fb7185" />
          <stop offset="100%" stop-color="#be185d" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-metro)`" />
      <path d="M26 43V20L46 16V39" stroke="white" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="21.5" cy="43.5" r="5" fill="white" />
      <circle cx="41.5" cy="39.5" r="5" fill="white" />
    </svg>

    <!-- 49. 进制与位运算: Binary Matrix Badge -->
    <svg v-else-if="normalizedId === 'base-bitwise'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-bitw`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#1e40af" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-bitw)`" />
      <text x="20" y="29" text-anchor="middle" fill="white" font-size="16" font-weight="800" font-family="ui-monospace, monospace">01</text>
      <text x="44" y="29" text-anchor="middle" fill="#a5f3fc" font-size="16" font-weight="800" font-family="ui-monospace, monospace">10</text>
      <text x="20" y="48" text-anchor="middle" fill="#a5f3fc" font-size="16" font-weight="800" font-family="ui-monospace, monospace">11</text>
      <text x="44" y="48" text-anchor="middle" fill="white" font-size="16" font-weight="800" font-family="ui-monospace, monospace">0x</text>
    </svg>

    <!-- 50. 符号与表情: Warm Golden Star & Smile -->
    <svg v-else-if="normalizedId === 'symbol-picker'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-symp`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fde047" />
          <stop offset="100%" stop-color="#ea580c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-symp)`" />
      <circle cx="32" cy="32" r="18" fill="white" fill-opacity="0.22" stroke="white" stroke-width="2.6" />
      <circle cx="25.5" cy="28" r="2.6" fill="white" />
      <circle cx="38.5" cy="28" r="2.6" fill="white" />
      <path d="M24 36.5C26 40.5 38 40.5 40 36.5" stroke="white" stroke-width="3" stroke-linecap="round" />
    </svg>

    <!-- 51. JWT 解码器: Fuchsia Purple Token Star -->
    <svg v-else-if="normalizedId === 'jwt-lab'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-jwt`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#e879f9" />
          <stop offset="100%" stop-color="#7e22ce" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-jwt)`" />
      <path d="M32 14V50M16 23L48 41M48 23L16 41" stroke="white" stroke-width="4" stroke-linecap="round" />
      <circle cx="32" cy="32" r="5" fill="#fde047" />
    </svg>

    <!-- 52. 大纲笔记: Indigo Structured Outline Tree -->
    <svg v-else-if="normalizedId === 'outliner'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-outline`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#818cf8" />
          <stop offset="100%" stop-color="#3730a3" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-outline)`" />
      <circle cx="17" cy="20" r="3.5" fill="white" />
      <rect x="25" y="17.5" width="24" height="5" rx="2.5" fill="white" />
      <circle cx="24" cy="32" r="3" fill="#a5f3fc" />
      <rect x="31" y="29.5" width="18" height="5" rx="2.5" fill="white" fill-opacity="0.88" />
      <circle cx="24" cy="44" r="3" fill="#86efac" />
      <rect x="31" y="41.5" width="15" height="5" rx="2.5" fill="white" fill-opacity="0.78" />
    </svg>

    <!-- 53. 语音备忘录: Authentic iOS Voice Memos Crimson Waveform on Charcoal -->
    <svg v-else-if="normalizedId === 'voice-memo'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-vm`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#27272a" />
          <stop offset="100%" stop-color="#09090b" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-vm)`" />
      <rect x="12" y="28" width="3.5" height="8" rx="1.75" fill="#fb7185" />
      <rect x="19" y="21" width="3.5" height="22" rx="1.75" fill="#f43f5e" />
      <rect x="26" y="13" width="3.5" height="38" rx="1.75" fill="#ef4444" />
      <rect x="33" y="23" width="3.5" height="18" rx="1.75" fill="white" />
      <rect x="40" y="16" width="3.5" height="32" rx="1.75" fill="#ef4444" />
      <rect x="47" y="25" width="3.5" height="14" rx="1.75" fill="#fb7185" />
    </svg>

    <!-- 54. 专注速读: Apple Books Warm Amber Open Book -->
    <svg v-else-if="normalizedId === 'speed-reader'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-sr`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fbbf24" />
          <stop offset="100%" stop-color="#ea580c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-sr)`" />
      <path d="M13 20C13 18.5 14.5 17.5 16.5 17.5C22 17.5 27.5 19 31 22V46C27.5 43.5 22 42 16.5 42C14.5 42 13 41 13 39.5V20Z" fill="white" />
      <path d="M51 20C51 18.5 49.5 17.5 47.5 17.5C42 17.5 36.5 19 33 22V46C36.5 43.5 42 42 47.5 42C49.5 42 51 41 51 39.5V20Z" fill="white" fill-opacity="0.92" />
      <rect x="31" y="14" width="2" height="36" rx="1" fill="#ef4444" />
    </svg>

    <!-- 55. 下班倒计时: Golden Sunset Briefcase & Spark -->
    <svg v-else-if="normalizedId === 'offwork-timer'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ow`" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fbbf24" />
          <stop offset="100%" stop-color="#ea580c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ow)`" />
      <circle cx="32" cy="34" r="16" stroke="white" stroke-width="3.5" fill="white" fill-opacity="0.16" />
      <path d="M32 24V34L39 38" stroke="white" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M25 14H39" stroke="white" stroke-width="3.5" stroke-linecap="round" />
    </svg>

    <!-- 56. 手记日记: Apple iOS 18 Journal Butterfly Bookmark -->
    <svg v-else-if="normalizedId === 'journal'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-jrn`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#c084fc" />
          <stop offset="55%" stop-color="#6366f1" />
          <stop offset="100%" stop-color="#3b82f6" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-jrn)`" />
      <path d="M32 32C28 21 15 17 15 27C15 34 23 36 32 34C24 38 19 45 25 48C30 50 32 42 32 36Z" fill="white" fill-opacity="0.95" />
      <path d="M32 32C36 21 49 17 49 27C49 34 41 36 32 34C40 38 45 45 39 48C34 50 32 42 32 36Z" fill="white" fill-opacity="0.78" />
    </svg>

    <!-- 57. cURL 解析器: Sky Blue API Terminal Chevron -->
    <svg v-else-if="normalizedId === 'curl-lab'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-curl`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#0369a1" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-curl)`" />
      <rect x="11" y="14" width="42" height="36" rx="8" fill="white" fill-opacity="0.16" stroke="white" stroke-width="2.6" />
      <path d="M20 26L27 32L20 38" stroke="white" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M31 38H44" stroke="#fde047" stroke-width="3.2" stroke-linecap="round" />
    </svg>

    <!-- 58. 屏幕检测: Teal RGB Color Calibration Monitor -->
    <svg v-else-if="normalizedId === 'display-test'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-disp`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#2dd4bf" />
          <stop offset="100%" stop-color="#0f766e" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-disp)`" />
      <rect x="12" y="15" width="40" height="27" rx="5" fill="#0f172a" stroke="white" stroke-width="2.6" />
      <rect x="16" y="19" width="10" height="19" rx="2" fill="#ef4444" />
      <rect x="27" y="19" width="10" height="19" rx="2" fill="#22c55e" />
      <rect x="38" y="19" width="10" height="19" rx="2" fill="#3b82f6" />
      <path d="M26 48H38M32 42V48" stroke="white" stroke-width="3" stroke-linecap="round" />
    </svg>

    <!-- 59. 格式互转桥: Emerald Dual Swap Arrows -->
    <svg v-else-if="normalizedId === 'format-bridge'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-fb`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#34d399" />
          <stop offset="100%" stop-color="#047857" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-fb)`" />
      <path d="M16 24H46M39 17L46 24L39 31" stroke="white" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M48 40H18M25 33L18 40L25 47" stroke="#fef08a" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 60. AA 分账: Rose Pink Receipt Split -->
    <svg v-else-if="normalizedId === 'split-bill'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-sb`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#f472b6" />
          <stop offset="100%" stop-color="#be185d" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-sb)`" />
      <path d="M18 14H46V50L41 46L36 50L32 46L28 50L23 46L18 50V14Z" fill="white" fill-opacity="0.95" />
      <rect x="24" y="22" width="16" height="3.2" rx="1.6" fill="#ec4899" />
      <rect x="24" y="29" width="11" height="3.2" rx="1.6" fill="#f472b6" />
      <rect x="24" y="36" width="16" height="3.2" rx="1.6" fill="#be185d" />
    </svg>

    <!-- 61. 睡眠周期: Midnight Indigo Crescent Moon & Stars -->
    <svg v-else-if="normalizedId === 'sleep-cycle'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-sc`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#4338ca" />
          <stop offset="100%" stop-color="#0f172a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-sc)`" />
      <path d="M38 15C27 16 19 25 20 36C21 46 31 53 42 50C35 48 30 41 30 33C30 25 33 19 38 15Z" fill="#fde047" />
      <circle cx="44" cy="22" r="2.2" fill="white" />
      <circle cx="49" cy="31" r="1.5" fill="white" fill-opacity="0.8" />
    </svg>

    <!-- 62. 表格工坊: Apple Numbers Green Grid Bars -->
    <svg v-else-if="normalizedId === 'table-builder'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-tb`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#4ade80" />
          <stop offset="100%" stop-color="#15803d" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-tb)`" />
      <rect x="13" y="16" width="38" height="32" rx="6" fill="white" fill-opacity="0.95" />
      <rect x="13" y="16" width="38" height="9" rx="4" fill="#16a34a" fill-opacity="0.25" />
      <path d="M13 25H51M13 36H51M26 16V48M39 16V48" stroke="#15803d" stroke-width="2" stroke-opacity="0.45" />
    </svg>

    <!-- 63. Linux 工具箱: Deep Slate Terminal Prompt -->
    <svg v-else-if="normalizedId === 'linux-kit'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-lk`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#334155" />
          <stop offset="100%" stop-color="#020617" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-lk)`" />
      <path d="M16 22L28 32L16 42" stroke="#4ade80" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M32 42H48" stroke="white" stroke-width="4" stroke-linecap="round" />
    </svg>

    <!-- 64. 比例与屏幕计算: Violet Aspect Ratio Frame -->
    <svg v-else-if="normalizedId === 'aspect-calc'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ac`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#a78bfa" />
          <stop offset="100%" stop-color="#6d28d9" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ac)`" />
      <rect x="12" y="18" width="40" height="28" rx="6" stroke="white" stroke-width="3" fill="white" fill-opacity="0.14" />
      <path d="M19 25H26M19 25V31M45 39H38M45 39V33" stroke="#fde047" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 65. 四象限矩阵: 4-Color Eisenhower Quadrant Grid -->
    <svg v-else-if="normalizedId === 'eisenhower'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-eh`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#1e293b" />
          <stop offset="100%" stop-color="#0f172a" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-eh)`" />
      <rect x="12" y="12" width="18" height="18" rx="5" fill="#f43f5e" />
      <rect x="34" y="12" width="18" height="18" rx="5" fill="#38bdf8" />
      <rect x="12" y="34" width="18" height="18" rx="5" fill="#fbbf24" />
      <rect x="34" y="34" width="18" height="18" rx="5" fill="#64748b" />
    </svg>

    <!-- 66. 图标工坊: Vibrant Rose-Violet Squircle Sparkle -->
    <svg v-else-if="normalizedId === 'icon-maker'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-im`" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#f43f5e" />
          <stop offset="55%" stop-color="#a855f7" />
          <stop offset="100%" stop-color="#3b82f6" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-im)`" />
      <rect x="15" y="15" width="34" height="34" rx="9" fill="white" fill-opacity="0.2" stroke="white" stroke-width="2.6" />
      <path d="M32 21L34.8 29.2L43 32L34.8 34.8L32 43L29.2 34.8L21 32L29.2 29.2L32 21Z" fill="white" />
    </svg>

    <!-- 67. 传输速度估算: Cyan Speedometer Dial -->
    <svg v-else-if="normalizedId === 'bandwidth-calc'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-bw`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#22d3ee" />
          <stop offset="100%" stop-color="#0369a1" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-bw)`" />
      <path d="M14 42A19 19 0 1 1 50 42" stroke="white" stroke-width="4" stroke-linecap="round" />
      <path d="M32 38L43 24" stroke="#fde047" stroke-width="3.6" stroke-linecap="round" />
      <circle cx="32" cy="38" r="3.5" fill="white" />
    </svg>

    <!-- 68. SQL 美化器: Royal Blue Database Cylinders -->
    <svg v-else-if="normalizedId === 'sql-format'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-sql`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#60a5fa" />
          <stop offset="100%" stop-color="#1d4ed8" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-sql)`" />
      <ellipse cx="32" cy="20" rx="16" ry="6" fill="white" fill-opacity="0.95" />
      <path d="M16 20V32C16 35.3 23.2 38 32 38C40.8 38 48 35.3 48 32V20" stroke="white" stroke-width="3" />
      <path d="M16 32V44C16 47.3 23.2 50 32 50C40.8 50 48 47.3 48 44V32" stroke="white" stroke-width="3" />
    </svg>

    <!-- 69. 语音朗读: Sky Blue Speaker & Sound Waves -->
    <svg v-else-if="normalizedId === 'text-speech'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-tts`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#2563eb" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-tts)`" />
      <path d="M16 26H24L35 17V47L24 38H16C14.3 38 13 36.7 13 35V29C13 27.3 14.3 26 16 26Z" fill="white" />
      <path d="M41 24C44.5 27.5 44.5 36.5 41 40" stroke="white" stroke-width="3.2" stroke-linecap="round" />
      <path d="M47 19C53 25 53 39 47 45" stroke="white" stroke-opacity="0.78" stroke-width="3.2" stroke-linecap="round" />
    </svg>

    <!-- 70. HIIT 间歇训练: Apple Fitness Neon Lime Activity Ring -->
    <svg v-else-if="normalizedId === 'hiit-timer'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-hiit`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#18181b" />
          <stop offset="100%" stop-color="#09090b" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-hiit)`" />
      <circle cx="32" cy="32" r="20" stroke="#84cc16" stroke-width="5.5" stroke-opacity="0.22" />
      <path d="M32 12A20 20 0 1 1 15 43" stroke="#a3e635" stroke-width="5.5" stroke-linecap="round" />
      <path d="M33 22L26 33H33L31 42L39 30H32L33 22Z" fill="#fde047" />
    </svg>

    <!-- 71. 测试数据工坊: Tangerine Orange Braces & Nodes -->
    <svg v-else-if="normalizedId === 'mock-data'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-mock`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fb923c" />
          <stop offset="100%" stop-color="#c2410c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-mock)`" />
      <path d="M23 17C19 17 18 19 18 22V27C18 30 16 32 13 32C16 32 18 34 18 37V42C18 45 19 47 23 47" stroke="white" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M41 17C45 17 46 19 46 22V27C46 30 48 32 51 32C48 32 46 34 46 37V42C46 45 45 47 41 47" stroke="white" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="27" cy="32" r="2.8" fill="#fef08a" />
      <circle cx="37" cy="32" r="2.8" fill="#fef08a" />
    </svg>

    <!-- 72. 演说提词器: Studio Black & Gold Scrolling Prompt -->
    <svg v-else-if="normalizedId === 'teleprompter'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-tp`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#27272a" />
          <stop offset="100%" stop-color="#09090b" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-tp)`" />
      <rect x="14" y="18" width="28" height="4" rx="2" fill="white" fill-opacity="0.45" />
      <rect x="14" y="29" width="36" height="5" rx="2.5" fill="#fbbf24" />
      <rect x="14" y="41" width="32" height="4" rx="2" fill="white" fill-opacity="0.7" />
    </svg>

    <!-- 73. JSON 结构对比: Teal Dual Diff Panels -->
    <svg v-else-if="normalizedId === 'json-diff'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-jd`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#2dd4bf" />
          <stop offset="100%" stop-color="#0f766e" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-jd)`" />
      <rect x="11" y="15" width="18" height="34" rx="5" fill="white" fill-opacity="0.92" />
      <rect x="35" y="15" width="18" height="34" rx="5" fill="white" fill-opacity="0.92" />
      <rect x="15" y="23" width="10" height="3.5" rx="1.75" fill="#f43f5e" />
      <rect x="39" y="23" width="10" height="3.5" rx="1.75" fill="#10b981" />
      <rect x="15" y="32" width="10" height="3.5" rx="1.75" fill="#94a3b8" />
      <rect x="39" y="32" width="10" height="3.5" rx="1.75" fill="#f59e0b" />
    </svg>

    <!-- 74. 命名风格转换: Indigo Aa Typography Badge -->
    <svg v-else-if="normalizedId === 'case-studio'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-cs`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#818cf8" />
          <stop offset="100%" stop-color="#4338ca" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-cs)`" />
      <path d="M16 44L25 20H29L38 44H33.5L31.4 38H22.6L20.5 44H16ZM23.8 34.2H30.2L27 24.8L23.8 34.2Z" fill="white" />
      <circle cx="45.5" cy="37.5" r="6.5" stroke="#fde047" stroke-width="3.2" />
      <path d="M52 31V44" stroke="#fde047" stroke-width="3.2" stroke-linecap="round" />
    </svg>

    <!-- 75. 薪资个税估算: Emerald Yen Coin & Chart -->
    <svg v-else-if="normalizedId === 'salary-tax'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-st`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#34d399" />
          <stop offset="100%" stop-color="#047857" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-st)`" />
      <path d="M21 18L32 32L43 18M32 32V48M22 35H42M22 41H42" stroke="white" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>

    <!-- 76. SVG 波浪工坊: Ocean Layered Wave Curves -->
    <svg v-else-if="normalizedId === 'wave-studio'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-ws`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#4f46e5" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-ws)`" />
      <path d="M0 34Q16 20 32 34T64 34V64H0Z" fill="white" fill-opacity="0.35" />
      <path d="M0 44Q16 30 32 44T64 44V64H0Z" fill="white" fill-opacity="0.72" />
      <path d="M0 53Q16 43 32 53T64 53V64H0Z" fill="white" />
    </svg>

    <!-- 77. 极简 2048: Golden Amber Tile Grid -->
    <svg v-else-if="normalizedId === 'zen-2048'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-2048`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#fbbf24" />
          <stop offset="100%" stop-color="#d97706" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-2048)`" />
      <rect x="11" y="11" width="19" height="19" rx="5" fill="white" fill-opacity="0.92" />
      <rect x="34" y="11" width="19" height="19" rx="5" fill="white" fill-opacity="0.45" />
      <rect x="11" y="34" width="19" height="19" rx="5" fill="white" fill-opacity="0.45" />
      <rect x="34" y="34" width="19" height="19" rx="5" fill="#f43f5e" />
      <text x="20.5" y="24.5" text-anchor="middle" fill="#b45309" font-family="sans-serif" font-weight="800" font-size="11">2</text>
      <text x="43.5" y="47.5" text-anchor="middle" fill="white" font-family="sans-serif" font-weight="800" font-size="11">8</text>
    </svg>

    <!-- 78. 摩斯电码: Amber Telegraph Dots & Dashes -->
    <svg v-else-if="normalizedId === 'morse-lab'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-morse`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#27272a" />
          <stop offset="100%" stop-color="#09090b" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-morse)`" />
      <circle cx="17" cy="22" r="4" fill="#fbbf24" />
      <circle cx="32" cy="22" r="4" fill="#fbbf24" />
      <circle cx="47" cy="22" r="4" fill="#fbbf24" />
      <rect x="13" y="30" width="16" height="6" rx="3" fill="white" />
      <rect x="35" y="30" width="16" height="6" rx="3" fill="white" />
      <circle cx="22" cy="44" r="3.5" fill="#fbbf24" />
      <rect x="31" y="41" width="18" height="6" rx="3" fill="#fbbf24" />
    </svg>

    <!-- 79. 日报助手: Blue Checklist Clipboard -->
    <svg v-else-if="normalizedId === 'worklog'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-wl`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#60a5fa" />
          <stop offset="100%" stop-color="#1d4ed8" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-wl)`" />
      <rect x="15" y="14" width="34" height="38" rx="6" fill="white" fill-opacity="0.95" />
      <rect x="24" y="10" width="16" height="7" rx="3.5" fill="#1e40af" />
      <path d="M21 26L24 29L29 24" stroke="#10b981" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      <rect x="33" y="25" width="11" height="3" rx="1.5" fill="#3b82f6" />
      <path d="M21 36L24 39L29 34" stroke="#10b981" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      <rect x="33" y="35" width="11" height="3" rx="1.5" fill="#60a5fa" />
      <rect x="21" y="44" width="20" height="3" rx="1.5" fill="#cbd5e1" />
    </svg>

    <!-- 80. 占位文本工坊: Violet Editorial Paragraph Lines -->
    <svg v-else-if="normalizedId === 'lorem-studio'" viewBox="0 0 64 64" class="size-full block" fill="none">
      <defs>
        <linearGradient :id="`${iconUid}-lr`" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#a78bfa" />
          <stop offset="100%" stop-color="#4f46e5" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" :fill="`url(#${iconUid}-lr)`" />
      <rect x="14" y="18" width="36" height="4.5" rx="2.25" fill="white" />
      <rect x="14" y="27" width="30" height="4.5" rx="2.25" fill="white" fill-opacity="0.85" />
      <rect x="14" y="36" width="36" height="4.5" rx="2.25" fill="white" fill-opacity="0.72" />
      <rect x="14" y="45" width="22" height="4.5" rx="2.25" fill="#fde047" />
    </svg>

    <!-- Custom / Third-Party Sandboxed Plugin Fallback -->
    <span
      v-else
      class="size-full flex items-center justify-center font-bold text-white tracking-tight"
      :class="size === 'sm' ? 'text-[11px]' : size === 'md' ? 'text-sm' : 'text-lg'"
      :style="{
        background: customPluginMeta?.iconBg || customPluginMeta?.accentColor || 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)',
      }"
    >
      {{ customPluginMeta?.iconText || (customPluginMeta?.name || '?').slice(0, 1) }}
    </span>
  </span>
</template>
