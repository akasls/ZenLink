<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { X, Home, Layers } from 'lucide-vue-next';
import { getAppPluginByViewId } from '@/plugins/registry';
import { useWallpaperStore } from '@/stores/wallpaper';
import { usePomodoroStore } from '@/stores/pomodoro';
import { useAmbienceStore } from '@/stores/ambience';
import { useEyeCareStore } from '@/stores/eyecare';
import { useStopwatchStore } from '@/stores/stopwatch';
import IosAppIcon from './IosAppIcon.vue';

const props = defineProps<{
  open: boolean;
  openViews: string[];
  activeView: string;
}>();

const emit = defineEmits<{
  close: [];
  selectView: [viewId: string];
  closeView: [viewId: string];
  goHome: [];
}>();

const wallpaperStore = useWallpaperStore();
const pomodoroStore = usePomodoroStore();
const ambienceStore = useAmbienceStore();
const eyeCareStore = useEyeCareStore();
const stopwatchStore = useStopwatchStore();
const isDark = computed(() => !wallpaperStore.isLightWallpaper);

function getLiveBadge(viewId: string): { label: string; cls: string } | null {
  if (viewId === 'pomodoro' && pomodoroStore.running) {
    return { label: `专注 ${pomodoroStore.formattedTime}`, cls: 'bg-rose-500/18 text-rose-500' };
  }
  if (viewId === 'ambience' && ambienceStore.playing) {
    return { label: '白噪音播放中', cls: 'bg-sky-500/18 text-sky-500' };
  }
  if (viewId === 'eye-care' && eyeCareStore.reminderActive) {
    return { label: `护眼 ${eyeCareStore.formattedRemaining}`, cls: 'bg-emerald-500/18 text-emerald-500' };
  }
  if (viewId === 'stopwatch-timer' && (stopwatchStore.swRunning || stopwatchStore.timers.some((t) => t.running))) {
    return { label: '后台计时中', cls: 'bg-amber-500/18 text-amber-500' };
  }
  return null;
}

const cards = computed(() =>
  props.openViews.map((viewId) => {
    const p = getAppPluginByViewId(viewId);
    const fallbackNames: Record<string, string> = {
      admin: '系统设置',
      memo: '备忘录',
      countdown: '倒数日',
      weather: '天气',
      plugins: '插件中心',
      wallpapers: '主题样式',
    };
    return {
      viewId,
      pluginId: p?.id || viewId,
      name: p?.name || fallbackNames[viewId] || viewId,
      desc: p?.description || '运行中的应用窗口',
      accent: p?.accentColor || '#007aff',
      liveBadge: getLiveBadge(viewId),
    };
  })
);

const focusedIndex = ref(0);

watch(
  () => [props.open, props.openViews.length],
  ([isOpen]) => {
    if (isOpen) {
      const idx = cards.value.findIndex((c) => c.viewId === props.activeView);
      focusedIndex.value = idx >= 0 ? idx : 0;
    }
  }
);

function onKeydown(e: KeyboardEvent) {
  if (!props.open) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    emit('close');
  } else if (e.key === 'ArrowRight' && cards.value.length > 0) {
    e.preventDefault();
    focusedIndex.value = (focusedIndex.value + 1) % cards.value.length;
  } else if (e.key === 'ArrowLeft' && cards.value.length > 0) {
    e.preventDefault();
    focusedIndex.value = (focusedIndex.value - 1 + cards.value.length) % cards.value.length;
  } else if (e.key === 'Enter' && cards.value[focusedIndex.value]) {
    e.preventDefault();
    emit('selectView', cards.value[focusedIndex.value].viewId);
    emit('close');
  } else if ((e.key === 'Backspace' || e.key === 'Delete') && cards.value[focusedIndex.value]) {
    e.preventDefault();
    emit('closeView', cards.value[focusedIndex.value].viewId);
    focusedIndex.value = Math.max(0, Math.min(focusedIndex.value, cards.value.length - 2));
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <Teleport to="body">
    <Transition name="ios-switcher">
      <div
        v-if="open"
        class="fixed inset-0 z-[88] flex flex-col bg-black/50 backdrop-blur-2xl text-white select-none"
        @click.self="emit('close')"
      >
        <!-- Header -->
        <div class="flex items-center justify-between px-6 sm:px-10 pt-6 pb-4 shrink-0">
          <div class="flex items-center gap-2.5">
            <Layers class="size-5 text-white/80" />
            <span class="text-base font-semibold tracking-tight">多任务切换器</span>
            <span class="text-xs px-2 py-0.5 rounded-full bg-white/15 text-white/80 tabular-nums">
              {{ cards.length }} 个应用
            </span>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="h-8 px-3.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              @click="emit('goHome'); emit('close')"
            >
              <Home class="size-3.5" />
              <span>返回桌面</span>
            </button>
            <button
              type="button"
              class="size-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors cursor-pointer"
              aria-label="关闭切换器"
              @click="emit('close')"
            >
              <X class="size-4" />
            </button>
          </div>
        </div>

        <!-- App Cards Grid -->
        <div
          class="flex-1 overflow-y-auto px-6 sm:px-10 pb-10 flex items-center justify-center"
          @click.self="emit('close')"
        >
          <div
            v-if="cards.length === 0"
            class="text-center space-y-2 py-16"
          >
            <p class="text-sm text-white/75">暂无后台运行的应用</p>
            <p class="text-xs text-white/45">打开任意插件后，按 Alt + Tab 可快速在应用间切换</p>
          </div>

          <div
            v-else
            class="w-full max-w-5xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 my-auto"
          >
            <div
              v-for="(card, idx) in cards"
              :key="card.viewId"
              class="group relative rounded-[24px] overflow-hidden border transition-all duration-200 hover:-translate-y-1 hover:shadow-2xl cursor-pointer flex flex-col"
              :class="[
                idx === focusedIndex
                  ? 'ring-2 ring-[#007aff] border-white/40 -translate-y-0.5'
                  : activeView === card.viewId
                    ? 'ring-1 ring-[#007aff]/60 border-white/30'
                    : 'border-white/15 hover:border-white/30',
                isDark ? 'text-white' : 'text-zinc-900',
              ]"
              :style="{
                backgroundColor: isDark ? 'rgba(28, 28, 30, 0.92)' : 'rgba(255, 255, 255, 0.94)',
              }"
              @mouseenter="focusedIndex = idx"
              @click="emit('selectView', card.viewId); emit('close')"
            >
              <!-- Card Top Bar -->
              <div class="px-4 py-3 flex items-center justify-between gap-2 border-b border-black/[0.06] dark:border-white/[0.08]">
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="size-7 rounded-[8px] overflow-hidden shrink-0 shadow-xs">
                    <IosAppIcon :plugin-id="card.pluginId" size="sm" class="!size-full !rounded-[inherit]" />
                  </span>
                  <span class="text-sm font-semibold truncate">{{ card.name }}</span>
                  <span
                    v-if="card.liveBadge"
                    class="text-[10px] px-1.5 py-0.5 rounded-full font-mono font-semibold shrink-0 tabular-nums"
                    :class="card.liveBadge.cls"
                  >
                    {{ card.liveBadge.label }}
                  </span>
                  <span
                    v-else-if="activeView === card.viewId"
                    class="text-[10px] px-1.5 py-0.5 rounded-full bg-[#007aff]/15 text-[#007aff] font-medium shrink-0"
                  >
                    当前
                  </span>
                </div>
                <button
                  type="button"
                  class="size-6 rounded-full flex items-center justify-center opacity-70 hover:opacity-100 hover:bg-rose-500 hover:text-white transition-all cursor-pointer shrink-0"
                  title="结束该应用"
                  @click.stop="emit('closeView', card.viewId)"
                >
                  <X class="size-3.5" />
                </button>
              </div>

              <!-- Card Preview Stage -->
              <div class="h-32 px-5 py-4 flex flex-col justify-between relative overflow-hidden">
                <div
                  class="absolute -right-6 -bottom-6 size-28 rounded-full blur-2xl opacity-25 pointer-events-none"
                  :style="{ backgroundColor: card.accent }"
                />
                <p class="text-xs leading-relaxed opacity-70 line-clamp-2 relative z-10">
                  {{ card.desc }}
                </p>
                <div class="flex items-center justify-between relative z-10">
                  <span class="text-[11px] opacity-55">点击切回应用</span>
                  <span class="size-10 rounded-[12px] overflow-hidden shadow-md">
                    <IosAppIcon :plugin-id="card.pluginId" size="md" class="!size-full !rounded-[inherit]" />
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ios-switcher-enter-active,
.ios-switcher-leave-active {
  transition:
    opacity 0.24s cubic-bezier(0.32, 0.72, 0, 1),
    transform 0.24s cubic-bezier(0.32, 0.72, 0, 1);
}
.ios-switcher-enter-from,
.ios-switcher-leave-to {
  opacity: 0;
  transform: scale(1.03);
}
</style>
