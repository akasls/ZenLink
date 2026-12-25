<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue';
import { Braces, KeyRound, Clock, Binary, Copy, Regex, Palette, Wrench } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

// 仅 2x1 模式需要每秒实时刷新 Unix 时间戳；2x2/4x2 在点击时实时读取，避免无意义的 1Hz 定时器订阅
const unixSec = ref(Math.floor(Date.now() / 1000));
let unixTimer: ReturnType<typeof setInterval> | null = null;
let shortcutTimer: ReturnType<typeof setTimeout> | null = null;

function stopUnixTimer() {
  if (unixTimer) {
    clearInterval(unixTimer);
    unixTimer = null;
  }
}

function startUnixTimer() {
  stopUnixTimer();
  unixSec.value = Math.floor(Date.now() / 1000);
  unixTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    unixSec.value = Math.floor(Date.now() / 1000);
  }, 1000);
}

watch(
  () => props.size === '2x1',
  (needsLiveTick) => {
    if (needsLiveTick) startUnixTimer();
    else stopUnixTimer();
  },
  { immediate: true }
);

function currentUnixSec(): number {
  return props.size === '2x1' ? unixSec.value : Math.floor(Date.now() / 1000);
}

onUnmounted(() => {
  stopUnixTimer();
  if (shortcutTimer) {
    clearTimeout(shortcutTimer);
    shortcutTimer = null;
  }
});

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function generatePassword(len = 16): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*';
  const buf = new Uint32Array(len);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < len; i++) buf[i] = Math.floor(Math.random() * chars.length);
  }
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
}

async function quickCopy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制 ${label}`);
  } catch {
    toast.error('复制失败');
  }
}

const SHORTCUTS = [
  { id: 'json', label: 'JSON', icon: Braces, color: 'text-indigo-500' },
  { id: 'base64', label: 'Base64', icon: Binary, color: 'text-sky-500' },
  { id: 'timestamp', label: '时间戳', icon: Clock, color: 'text-amber-500' },
  { id: 'generator', label: '强密码', icon: KeyRound, color: 'text-emerald-500' },
  { id: 'regex', label: '正则', icon: Regex, color: 'text-rose-500' },
  { id: 'color', label: '色值', icon: Palette, color: 'text-violet-500' },
];

function openShortcutTool(coreTabId: string) {
  try {
    localStorage.setItem('zl_suite_tool_devtools', 'core');
    sessionStorage.setItem('zl_devtools_core_tab', coreTabId);
  } catch {}
  emit('openApp', 'devtools');
  if (shortcutTimer) clearTimeout(shortcutTimer);
  shortcutTimer = setTimeout(() => {
    shortcutTimer = null;
    window.dispatchEvent(new CustomEvent('zenlink:suite-select', { detail: { suiteKey: 'devtools', toolId: 'core' } }));
    window.dispatchEvent(new CustomEvent('zenlink:devtools-core-tab', { detail: { tab: coreTabId } }));
  }, 60);
}
</script>

<template>
  <!-- 2x1 实时时间戳 + 一键 UUID -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'devtools')"
  >
    <div class="min-w-0">
      <div class="text-[10px] text-muted-foreground font-medium">Unix 时间戳</div>
      <button
        type="button"
        class="text-sm font-bold font-mono tabular-nums mt-0.5 hover:text-foreground/75 transition-colors cursor-pointer"
        title="点击复制时间戳"
        @click.stop="quickCopy(String(unixSec), `时间戳 ${unixSec}`)"
      >
        {{ unixSec }}
      </button>
    </div>
    <button
      type="button"
      class="h-7 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 active:scale-95 transition-all cursor-pointer"
      @click.stop="quickCopy(generateUuid(), 'UUID')"
    >
      <Copy class="size-3" />
      <span>UUID</span>
    </button>
  </div>

  <!-- 2x2 统一原生磨砂顶栏快捷工具四宫格 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'devtools')"
  >
    <div class="zen-widget-header h-9 px-3 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-1.5 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
          <Wrench class="size-3" />
        </span>
        <span class="text-xs font-semibold whitespace-nowrap truncate">{{ config?.title || '开发工具箱' }}</span>
      </div>
      <button
        type="button"
        class="hidden lg:inline-flex px-2 py-0.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-[10px] font-medium text-foreground shrink-0 whitespace-nowrap transition-colors cursor-pointer"
        :title="`点击复制当前 Unix 秒级时间戳`"
        @click.stop="() => { const ts = currentUnixSec(); quickCopy(String(ts), `Unix 时间戳 ${ts}`); }"
      >
        时间戳
      </button>
    </div>

    <div class="flex-1 p-2.5 grid grid-cols-2 gap-2">
      <button
        v-for="item in SHORTCUTS.slice(0, 4)"
        :key="item.id"
        type="button"
        class="rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.085] p-2.5 flex flex-col items-start justify-between transition-colors cursor-pointer"
        @click.stop="openShortcutTool(item.id)"
      >
        <component :is="item.icon" class="size-4" :class="item.color" />
        <span class="text-[11px] font-medium text-foreground">{{ item.label }}</span>
      </button>
    </div>
  </div>

  <!-- 4x2 统一原生磨砂顶栏完整快捷开发面板 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'devtools')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
          <Wrench class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '开发工具箱' }}</span>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          class="px-2.5 py-0.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-[10.5px] font-medium text-foreground transition-colors cursor-pointer"
          @click.stop="quickCopy(generateUuid(), 'UUID')"
        >
          复制 UUID
        </button>
        <button
          type="button"
          class="px-2.5 py-0.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-[10.5px] font-medium text-foreground transition-colors cursor-pointer"
          @click.stop="quickCopy(generatePassword(16), '16位强密码')"
        >
          生成密码
        </button>
      </div>
    </div>

    <div class="flex-1 p-3 grid grid-cols-3 gap-2">
      <button
        v-for="item in SHORTCUTS"
        :key="item.id"
        type="button"
        class="rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.085] px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer text-left"
        @click.stop="openShortcutTool(item.id)"
      >
        <component :is="item.icon" class="size-4 shrink-0" :class="item.color" />
        <span class="text-xs font-medium text-foreground truncate">{{ item.label }}</span>
      </button>
    </div>
  </div>
</template>
