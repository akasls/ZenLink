<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import {
  Sun,
  Moon,
  Sparkles,
  Shuffle,
  SlidersHorizontal,
  Lock,
  Palette,
  Blocks,
  Droplets,
  Contrast,
  Clock,
  Headphones,
  Play,
  Pause,
  Layers,
  Keyboard,
  CheckCircle2,
  Wallet,
  SunMoon,
} from 'lucide-vue-next';
import { useWallpaperStore, type AppearanceMode } from '@/stores/wallpaper';
import { usePluginStore } from '@/stores/plugins';
import { useAmbienceStore } from '@/stores/ambience';
import { useHabitsStore } from '@/stores/habits';
import { useLedgerStore } from '@/stores/ledger';
import { useEyeCareStore } from '@/stores/eyecare';
import { getAppPluginByViewId } from '@/plugins/registry';
import { Slider } from '@/components/ui/slider';
import IosAppIcon from './IosAppIcon.vue';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{
  open: boolean;
  recentViews: string[];
}>();

const emit = defineEmits<{
  close: [];
  openStandby: [];
  openApp: [viewId: string];
  openWallpaperStudio: [];
  openPluginStore: [];
  openAppSwitcher: [];
  openShortcuts: [];
}>();

const wallpaperStore = useWallpaperStore();
const pluginStore = usePluginStore();
const ambienceStore = useAmbienceStore();
const habitsStore = useHabitsStore();
const ledgerStore = useLedgerStore();
const eyeCareStore = useEyeCareStore();

const ambienceLabel = computed(() => {
  if (ambienceStore.activeTracks.length === 0) return '点击开启自然白噪音';
  return ambienceStore.activeTracks.map((t) => t.name.slice(0, 2)).join(' · ');
});

const focusModeActive = computed(() => ambienceStore.playing && eyeCareStore.reminderActive);

function toggleFocusMode() {
  if (focusModeActive.value) {
    if (ambienceStore.playing) ambienceStore.togglePlay();
    if (eyeCareStore.reminderActive) eyeCareStore.toggleReminder();
    toast.success('已退出专注模式');
  } else {
    if (!ambienceStore.playing) ambienceStore.togglePlay();
    if (!eyeCareStore.reminderActive) eyeCareStore.toggleReminder();
    toast.success('已开启专注模式（白噪音 + 20-20-20 护眼）');
  }
}

const isDark = computed(() => !wallpaperStore.isLightWallpaper);

const APPEARANCE_OPTIONS: Array<{ value: AppearanceMode; label: string; icon: any }> = [
  { value: 'auto', label: '自动', icon: Sparkles },
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
];

const ACCENT_DOTS = [
  { hex: '', label: '自适应' },
  { hex: '#007aff', label: 'iOS 蓝' },
  { hex: '#34c759', label: '翠绿' },
  { hex: '#ff9500', label: '暖橙' },
  { hex: '#ff2d55', label: '莓红' },
  { hex: '#af52de', label: '薰衣草' },
  { hex: '#5ac8fa', label: '天青' },
];

const recentApps = computed(() =>
  props.recentViews
    .map((viewId) => {
      const p = getAppPluginByViewId(viewId);
      if (!p) return null;
      return { viewId, pluginId: p.id, name: p.name };
    })
    .filter((x): x is { viewId: string; pluginId: string; name: string } => Boolean(x))
    .slice(0, 4)
);

const blurModel = computed({
  get: () => [wallpaperStore.config.blur],
  set: (v: number[]) => wallpaperStore.updateConfig({ blur: Math.round(v[0] ?? 0) }),
});

const overlayModel = computed({
  get: () => [Math.round(wallpaperStore.config.overlayOpacity)],
  set: (v: number[]) =>
    wallpaperStore.updateConfig({ overlayOpacity: Math.round(v[0] ?? 0) }),
});

function handleRotateWallpaper() {
  wallpaperStore.rotateWallpaper(true);
  toast.success('已切换壁纸');
}

function handleToggleEditMode() {
  const next = !pluginStore.editMode;
  pluginStore.setEditMode(next);
  emit('close');
}

function handleStandby() {
  emit('close');
  emit('openStandby');
}

function handleOpenRecent(viewId: string) {
  emit('close');
  emit('openApp', viewId);
}

function onKeyDown(e: KeyboardEvent) {
  if (props.open && e.key === 'Escape') {
    e.stopPropagation();
    emit('close');
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onUnmounted(() => window.removeEventListener('keydown', onKeyDown));
</script>

<template>
  <Teleport to="body">
    <Transition name="ios-cc-backdrop">
      <div
        v-if="open"
        class="fixed inset-0 z-[80] bg-black/15 backdrop-blur-[2px]"
        @click="emit('close')"
      />
    </Transition>

    <Transition name="ios-cc-panel">
      <section
        v-if="open"
        class="fixed top-12 right-3 sm:right-6 z-[81] w-[calc(100vw-24px)] max-w-[336px] max-h-[calc(100dvh-64px)] overflow-y-auto overscroll-contain rounded-[28px] p-3 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.42)] backdrop-blur-2xl select-none transition-colors"
        :class="
          isDark
            ? 'text-white ring-1 ring-white/[0.14]'
            : 'text-zinc-900 ring-1 ring-black/[0.1]'
        "
        :style="{
          backgroundColor: isDark ? 'rgba(28, 28, 30, 0.90)' : 'rgba(255, 255, 255, 0.93)',
        }"
        role="dialog"
        aria-label="控制中心"
        @click.stop
      >
        <!-- Row 1: Appearance 3-way iOS Segmented Control -->
        <div
          class="rounded-[18px] p-1 grid grid-cols-3 gap-1 mb-2"
          :class="isDark ? 'bg-white/[0.08]' : 'bg-black/[0.06]'"
        >
          <button
            v-for="opt in APPEARANCE_OPTIONS"
            :key="opt.value"
            type="button"
            class="h-8 rounded-[14px] flex items-center justify-center gap-1.5 text-[12px] font-medium transition-all cursor-pointer"
            :class="
              wallpaperStore.config.appearanceMode === opt.value
                ? isDark
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'bg-white text-zinc-950 shadow-sm'
                : isDark
                  ? 'text-white/70 hover:text-white'
                  : 'text-zinc-600 hover:text-zinc-950'
            "
            @click="wallpaperStore.updateConfig({ appearanceMode: opt.value })"
          >
            <component :is="opt.icon" class="size-3.5" />
            <span>{{ opt.label }}</span>
          </button>
        </div>

        <!-- Row 2: 2x2 Quick Action Bento Tiles -->
        <div class="grid grid-cols-2 gap-2 mb-2">
          <button
            type="button"
            class="h-12 rounded-[16px] px-2.5 flex items-center gap-2 transition-all active:scale-[0.97] cursor-pointer text-left"
            :class="
              pluginStore.editMode
                ? 'bg-[#007aff] text-white shadow-sm'
                : isDark
                  ? 'bg-white/[0.09] hover:bg-white/[0.14] text-white'
                  : 'bg-black/[0.05] hover:bg-black/[0.08] text-zinc-900'
            "
            @click="handleToggleEditMode"
          >
            <span
              class="size-8 rounded-full flex items-center justify-center shrink-0"
              :class="
                pluginStore.editMode
                  ? 'bg-white/25 text-white'
                  : isDark
                    ? 'bg-white/[0.12] text-white'
                    : 'bg-white text-zinc-800 shadow-xs'
              "
            >
              <SlidersHorizontal class="size-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[12.5px] font-semibold leading-tight truncate">编辑桌面</div>
              <div class="text-[10.5px] opacity-70 truncate">
                {{ pluginStore.editMode ? '调整中' : '拖拽与排版' }}
              </div>
            </div>
          </button>

          <button
            type="button"
            class="h-12 rounded-[16px] px-2.5 flex items-center gap-2 transition-all active:scale-[0.97] cursor-pointer text-left"
            :class="
              isDark
                ? 'bg-white/[0.09] hover:bg-white/[0.14] text-white'
                : 'bg-black/[0.05] hover:bg-black/[0.08] text-zinc-900'
            "
            @click="handleRotateWallpaper"
          >
            <span
              class="size-8 rounded-full flex items-center justify-center shrink-0"
              :class="isDark ? 'bg-indigo-500/30 text-indigo-300' : 'bg-indigo-500/15 text-indigo-600'"
            >
              <Shuffle class="size-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[12.5px] font-semibold leading-tight truncate">换张壁纸</div>
              <div class="text-[10.5px] opacity-65 truncate">即刻刷新氛围</div>
            </div>
          </button>

          <button
            type="button"
            class="h-12 rounded-[16px] px-2.5 flex items-center gap-2 transition-all active:scale-[0.97] cursor-pointer text-left"
            :class="
              eyeCareStore.nightShiftEnabled
                ? 'bg-amber-500 text-white shadow-sm'
                : isDark
                  ? 'bg-white/[0.09] hover:bg-white/[0.14] text-white'
                  : 'bg-black/[0.05] hover:bg-black/[0.08] text-zinc-900'
            "
            @click="eyeCareStore.toggleNightShift()"
          >
            <span
              class="size-8 rounded-full flex items-center justify-center shrink-0"
              :class="
                eyeCareStore.nightShiftEnabled
                  ? 'bg-white/25 text-white'
                  : isDark
                    ? 'bg-amber-500/25 text-amber-300'
                    : 'bg-amber-500/15 text-amber-600'
              "
            >
              <SunMoon class="size-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[12.5px] font-semibold leading-tight truncate">夜览护眼</div>
              <div class="text-[10.5px] opacity-70 truncate">
                {{ eyeCareStore.nightShiftEnabled ? `已开启 ${eyeCareStore.nightShiftWarmth}%` : '暖屏降蓝光' }}
              </div>
            </div>
          </button>

          <button
            type="button"
            class="h-12 rounded-[16px] px-2.5 flex items-center gap-2 transition-all active:scale-[0.97] cursor-pointer text-left"
            :class="
              isDark
                ? 'bg-white/[0.09] hover:bg-white/[0.14] text-white'
                : 'bg-black/[0.05] hover:bg-black/[0.08] text-zinc-900'
            "
            @click="handleStandby"
          >
            <span
              class="size-8 rounded-full flex items-center justify-center shrink-0"
              :class="isDark ? 'bg-sky-500/25 text-sky-300' : 'bg-sky-500/15 text-sky-600'"
            >
              <Lock class="size-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[12.5px] font-semibold leading-tight truncate">待机锁屏</div>
              <div class="text-[10.5px] opacity-65 truncate">Alt + L</div>
            </div>
          </button>
        </div>

        <div class="grid grid-cols-2 gap-2 mb-2.5">
          <button
            type="button"
            class="h-9 rounded-[14px] inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.97] cursor-pointer"
            :class="
              isDark
                ? 'bg-white/[0.09] hover:bg-white/[0.14] text-white'
                : 'bg-black/[0.05] hover:bg-black/[0.08] text-zinc-900'
            "
            title="主题样式"
            @click="emit('close'); emit('openWallpaperStudio')"
          >
            <Palette class="size-3.5 opacity-85" />
            <span class="text-[11.5px] font-medium">主题样式</span>
          </button>
          <button
            type="button"
            class="h-9 rounded-[14px] inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.97] cursor-pointer"
            :class="
              isDark
                ? 'bg-white/[0.09] hover:bg-white/[0.14] text-white'
                : 'bg-black/[0.05] hover:bg-black/[0.08] text-zinc-900'
            "
            title="插件中心"
            @click="emit('close'); emit('openPluginStore')"
          >
            <Blocks class="size-3.5 opacity-85" />
            <span class="text-[11.5px] font-medium">插件中心</span>
          </button>
        </div>

        <!-- Row 3: Wallpaper Blur & Dim Sliders -->
        <div
          class="rounded-[18px] p-3 space-y-3 mb-2.5"
          :class="isDark ? 'bg-white/[0.08]' : 'bg-black/[0.045]'"
        >
          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="inline-flex items-center gap-1.5 font-medium opacity-85">
                <Droplets class="size-3.5" />
                壁纸景深模糊
              </span>
              <span class="tabular-nums opacity-65">{{ wallpaperStore.config.blur }}px</span>
            </div>
            <Slider v-model="blurModel" :min="0" :max="24" :step="1" />
          </div>

          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="inline-flex items-center gap-1.5 font-medium opacity-85">
                <Contrast class="size-3.5" />
                壁纸遮罩暗度
              </span>
              <span class="tabular-nums opacity-65">
                {{ Math.round(wallpaperStore.config.overlayOpacity) }}%
              </span>
            </div>
            <Slider v-model="overlayModel" :min="0" :max="70" :step="5" />
          </div>
        </div>

        <!-- Row 3.4: iOS Focus Mode One-Tap Pill -->
        <button
          type="button"
          class="w-full rounded-[18px] px-3.5 py-2.5 flex items-center justify-between gap-2.5 mb-2.5 transition-all active:scale-[0.98] cursor-pointer text-left"
          :class="
            focusModeActive
              ? 'bg-indigo-500 text-white shadow-sm'
              : isDark
                ? 'bg-white/[0.08] hover:bg-white/[0.13] text-white'
                : 'bg-black/[0.045] hover:bg-black/[0.08] text-zinc-900'
          "
          @click="toggleFocusMode"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span
              class="size-8 rounded-full flex items-center justify-center shrink-0"
              :class="focusModeActive ? 'bg-white/25 text-white' : 'bg-indigo-500/20 text-indigo-500'"
            >
              <Moon class="size-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[12px] font-semibold leading-tight">专注模式 (Focus)</div>
              <div class="text-[10.5px] opacity-70 truncate">
                {{ focusModeActive ? '白噪音 + 护眼提醒运行中' : '一键联动白噪音与 20-20-20 护眼' }}
              </div>
            </div>
          </div>
          <span class="text-[11px] font-semibold shrink-0 opacity-85">
            {{ focusModeActive ? '开启' : '关闭' }}
          </span>
        </button>

        <!-- Row 3.5: iOS Now Playing / Ambient Sound Mini Bar -->
        <div
          class="rounded-[18px] px-3 py-2.5 flex items-center justify-between gap-2.5 mb-2.5"
          :class="isDark ? 'bg-white/[0.08]' : 'bg-black/[0.045]'"
        >
          <button
            type="button"
            class="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
            @click="emit('close'); emit('openApp', 'ambience')"
          >
            <span
              class="size-8 rounded-xl flex items-center justify-center shrink-0 text-white"
              style="background: linear-gradient(135deg, #38bdf8 0%, #6366f1 100%)"
            >
              <Headphones class="size-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[12px] font-semibold leading-tight truncate">专注白噪</div>
              <div class="text-[10.5px] opacity-65 truncate">
                {{ ambienceStore.playing ? `播放中 · ${ambienceLabel}` : ambienceLabel }}
              </div>
            </div>
          </button>
          <button
            type="button"
            class="size-8 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 cursor-pointer"
            :class="
              ambienceStore.playing
                ? 'bg-[#007aff] text-white'
                : isDark
                  ? 'bg-white/[0.14] text-white'
                  : 'bg-white text-zinc-900 shadow-xs'
            "
            :title="ambienceStore.playing ? '暂停白噪音' : '播放白噪音'"
            @click="ambienceStore.togglePlay()"
          >
            <Pause v-if="ambienceStore.playing" class="size-3.5 fill-current" />
            <Play v-else class="size-3.5 fill-current ml-0.5" />
          </button>
        </div>

        <!-- Row 4: Accent Color Quick Dots -->
        <div
          class="rounded-[18px] px-3 py-2.5 flex items-center justify-between gap-2"
          :class="[
            isDark ? 'bg-white/[0.08]' : 'bg-black/[0.045]',
            recentApps.length > 0 ? 'mb-2.5' : '',
          ]"
        >
          <span class="text-[11.5px] font-medium opacity-80 shrink-0">强调色</span>
          <div class="flex items-center gap-1.5">
            <button
              v-for="dot in ACCENT_DOTS"
              :key="dot.label"
              type="button"
              class="size-5 rounded-full transition-transform hover:scale-110 active:scale-95 cursor-pointer flex items-center justify-center"
              :style="
                dot.hex
                  ? { background: dot.hex }
                  : {
                      background:
                        'conic-gradient(from 0deg, #ff3b30, #ff9500, #ffcc00, #34c759, #007aff, #af52de, #ff3b30)',
                    }
              "
              :class="
                (wallpaperStore.config.accentColor || '') === dot.hex
                  ? isDark
                    ? 'ring-2 ring-white ring-offset-2 ring-offset-[#262629]'
                    : 'ring-2 ring-zinc-900 ring-offset-2 ring-offset-white'
                  : 'opacity-85 hover:opacity-100'
              "
              :title="dot.label"
              @click="wallpaperStore.updateConfig({ accentColor: dot.hex })"
            />
          </div>
        </div>

        <!-- Row 5: Today OS Summary Pills -->
        <div class="grid grid-cols-2 gap-2 mb-2.5">
          <button
            type="button"
            class="rounded-[16px] px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer"
            :class="isDark ? 'bg-white/[0.08] hover:bg-white/[0.13]' : 'bg-black/[0.045] hover:bg-black/[0.08]'"
            @click="emit('close'); emit('openApp', 'habits')"
          >
            <span class="inline-flex items-center gap-1.5 text-[11px] font-medium opacity-85 truncate">
              <CheckCircle2 class="size-3.5 text-emerald-500 shrink-0" />
              <span>习惯</span>
            </span>
            <span class="text-[11px] font-bold tabular-nums shrink-0">
              {{ habitsStore.todayCompletedCount }}/{{ habitsStore.habits.length }}
            </span>
          </button>

          <button
            type="button"
            class="rounded-[16px] px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer"
            :class="isDark ? 'bg-white/[0.08] hover:bg-white/[0.13]' : 'bg-black/[0.045] hover:bg-black/[0.08]'"
            @click="emit('close'); emit('openApp', 'ledger')"
          >
            <span class="inline-flex items-center gap-1.5 text-[11px] font-medium opacity-85 truncate">
              <Wallet class="size-3.5 text-pink-500 shrink-0" />
              <span>今日</span>
            </span>
            <span class="text-[11px] font-bold tabular-nums shrink-0">
              ¥{{ ledgerStore.todayExpense.toFixed(0) }}
            </span>
          </button>
        </div>

        <!-- Row 6: Recent Opened Apps Switcher -->
        <div
          v-if="recentApps.length > 0"
          class="rounded-[18px] p-2.5 mb-2.5"
          :class="isDark ? 'bg-white/[0.08]' : 'bg-black/[0.045]'"
        >
          <div class="flex items-center gap-1 text-[10.5px] font-medium opacity-65 px-0.5 mb-2">
            <Clock class="size-3" />
            <span>最近打开</span>
          </div>
          <div class="grid grid-cols-4 gap-2">
            <button
              v-for="app in recentApps"
              :key="app.viewId"
              type="button"
              class="flex flex-col items-center gap-1 group cursor-pointer"
              @click="handleOpenRecent(app.viewId)"
            >
              <span class="size-10 rounded-[11px] overflow-hidden shadow-sm transition-transform group-hover:scale-105 group-active:scale-95">
                <IosAppIcon :plugin-id="app.pluginId" size="lg" />
              </span>
              <span class="text-[10px] leading-tight truncate max-w-full opacity-80">
                {{ app.name }}
              </span>
            </button>
          </div>
        </div>

        <!-- Row 7: OS Utilities Footer (App Switcher + Keyboard Shortcuts) -->
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            class="h-8 rounded-[14px] px-2.5 inline-flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer"
            :class="isDark ? 'bg-white/[0.08] hover:bg-white/[0.14] text-white/85' : 'bg-black/[0.045] hover:bg-black/[0.08] text-zinc-700'"
            @click="emit('close'); emit('openAppSwitcher')"
          >
            <Layers class="size-3.5" />
            <span>多任务 (Alt+Tab)</span>
          </button>
          <button
            type="button"
            class="h-8 rounded-[14px] px-2.5 inline-flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer"
            :class="isDark ? 'bg-white/[0.08] hover:bg-white/[0.14] text-white/85' : 'bg-black/[0.045] hover:bg-black/[0.08] text-zinc-700'"
            @click="emit('close'); emit('openShortcuts')"
          >
            <Keyboard class="size-3.5" />
            <span>快捷键 (?)</span>
          </button>
        </div>
      </section>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ios-cc-backdrop-enter-active,
.ios-cc-backdrop-leave-active {
  transition: opacity 0.2s ease;
}
.ios-cc-backdrop-enter-from,
.ios-cc-backdrop-leave-to {
  opacity: 0;
}

.ios-cc-panel-enter-active {
  transition:
    opacity 0.22s cubic-bezier(0.32, 0.72, 0, 1),
    transform 0.24s cubic-bezier(0.32, 0.72, 0, 1);
  transform-origin: top right;
}
.ios-cc-panel-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s ease;
  transform-origin: top right;
}
.ios-cc-panel-enter-from,
.ios-cc-panel-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.94);
}
</style>
