<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from 'vue';
import {
  Sun,
  Moon,
  Sparkles,
  Shuffle,
  SlidersHorizontal,
  Palette,
  Blocks,
  Clock,
  Headphones,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Music,
  Keyboard,
  CheckCircle2,
  Wallet,
  SunMoon,
} from 'lucide-vue-next';
import { useWallpaperStore, THEME_PACK_PRESETS, type AppearanceMode } from '@/stores/wallpaper';
import { usePluginStore } from '@/stores/plugins';
import { useAmbienceStore } from '@/stores/ambience';
import { useHabitsStore } from '@/stores/habits';
import { useLedgerStore } from '@/stores/ledger';
import { useEyeCareStore } from '@/stores/eyecare';
import { useYtMusicStore } from '@/stores/ytmusic';
import { getAppPluginByViewId } from '@/plugins/registry';
import IosAppIcon from './IosAppIcon.vue';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{
  open: boolean;
  recentViews: string[];
}>();

const emit = defineEmits<{
  close: [];
  openApp: [viewId: string];
  openWallpaperStudio: [];
  openPluginStore: [];
  openShortcuts: [];
}>();

const wallpaperStore = useWallpaperStore();
const pluginStore = usePluginStore();
const ambienceStore = useAmbienceStore();
const habitsStore = useHabitsStore();
const ledgerStore = useLedgerStore();
const eyeCareStore = useEyeCareStore();
const ytMusicStore = useYtMusicStore();
const ytCoverFailed = ref(false);
watch(
  () => ytMusicStore.currentTrack?.thumbnail,
  () => {
    ytCoverFailed.value = false;
  }
);

const ambienceLabel = computed(() => {
  if (ambienceStore.activeTracks.length === 0) return '点击开启自然白噪音';
  return ambienceStore.activeTracks.map((t) => t.name.slice(0, 2)).join(' · ');
});

const isDark = computed(() => !wallpaperStore.isLightWallpaper);

const APPEARANCE_OPTIONS: Array<{ value: AppearanceMode; label: string; icon: any }> = [
  { value: 'auto', label: '自动', icon: Sparkles },
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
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

function handleRotateWallpaper() {
  const ok = wallpaperStore.rotateWallpaper(true);
  if (ok) {
    toast.success('已从我的壁纸库切换壁纸');
  } else {
    toast.info('我的壁纸库为空，请先收藏或上传壁纸');
  }
}

function handleToggleEditMode() {
  const next = !pluginStore.editMode;
  pluginStore.setEditMode(next);
  emit('close');
}

function handleOpenAmbience() {
  try {
    localStorage.setItem('zl_suite_tool_pomodoro', 'ambience');
  } catch {}
  emit('close');
  emit('openApp', 'pomodoro');
  setTimeout(() => {
    window.dispatchEvent(
      new CustomEvent('zenlink:suite-select', {
        detail: { suiteKey: 'pomodoro', toolId: 'ambience' },
      })
    );
  }, 40);
}

function handleOpenRecent(viewId: string) {
  emit('close');
  emit('openApp', viewId);
}

function onKeyDown(e: KeyboardEvent) {
  if (props.open && e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    emit('close');
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown, true));
onUnmounted(() => window.removeEventListener('keydown', onKeyDown, true));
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
        class="fixed top-10 right-3 sm:right-6 z-[81] w-[calc(100vw-24px)] max-w-[336px] max-h-[calc(100dvh-48px)] overflow-y-auto overscroll-contain rounded-[26px] p-2.5 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.42)] backdrop-blur-2xl select-none transition-colors"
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
                ? 'bg-white text-zinc-950 shadow-sm'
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
              <div class="text-[10.5px] opacity-65 truncate">我的壁纸库</div>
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
            @click="emit('close'); emit('openWallpaperStudio')"
          >
            <span
              class="size-8 rounded-full flex items-center justify-center shrink-0"
              :class="isDark ? 'bg-pink-500/25 text-pink-300' : 'bg-pink-500/15 text-pink-600'"
            >
              <Palette class="size-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[12.5px] font-semibold leading-tight truncate">主题样式</div>
              <div class="text-[10.5px] opacity-65 truncate">壁纸与外观</div>
            </div>
          </button>
        </div>

        <!-- Row 2.8: YouTube Music Now Playing Bar -->
        <div
          v-if="ytMusicStore.currentTrack"
          class="rounded-[16px] px-3 py-2 flex items-center justify-between gap-2 mb-2"
          :class="isDark ? 'bg-white/[0.08]' : 'bg-black/[0.045]'"
        >
          <button
            type="button"
            class="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
            @click="emit('close'); emit('openApp', 'ytmusic')"
          >
            <img
              v-if="ytMusicStore.currentTrack.thumbnail && !ytCoverFailed"
              :src="ytMusicStore.currentTrack.thumbnail"
              :alt="ytMusicStore.currentTrack.title"
              class="size-9 rounded-xl object-cover shrink-0 shadow-xs"
              @error="ytCoverFailed = true"
            />
            <span
              v-else
              class="size-9 rounded-xl shrink-0 shadow-xs flex items-center justify-center text-white"
              style="background: linear-gradient(135deg, #f43f5e 0%, #e11d48 100%)"
            >
              <Music class="size-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[12px] font-semibold leading-tight truncate">
                {{ ytMusicStore.currentTrack.title }}
              </div>
              <div class="text-[10.5px] opacity-65 truncate flex items-center gap-1 mt-0.5">
                <Music class="size-2.5 text-rose-500 shrink-0" />
                <span class="truncate">{{ ytMusicStore.currentTrack.artist }}</span>
              </div>
            </div>
          </button>
          <div class="flex items-center gap-1 shrink-0">
            <button
              type="button"
              class="size-7 rounded-full flex items-center justify-center transition-colors cursor-pointer"
              :class="isDark ? 'hover:bg-white/15 text-white/85' : 'hover:bg-black/10 text-zinc-700'"
              title="上一曲"
              @click="ytMusicStore.prevTrack()"
            >
              <SkipBack class="size-3.5 fill-current" />
            </button>
            <button
              type="button"
              class="size-8 rounded-full flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
              :class="
                ytMusicStore.playing
                  ? 'bg-rose-500 text-white'
                  : isDark
                    ? 'bg-white/[0.14] text-white'
                    : 'bg-white text-zinc-900 shadow-xs'
              "
              :title="ytMusicStore.playing ? '暂停' : '播放'"
              @click="ytMusicStore.togglePlay()"
            >
              <Pause v-if="ytMusicStore.playing" class="size-3.5 fill-current" />
              <Play v-else class="size-3.5 fill-current ml-0.5" />
            </button>
            <button
              type="button"
              class="size-7 rounded-full flex items-center justify-center transition-colors cursor-pointer"
              :class="isDark ? 'hover:bg-white/15 text-white/85' : 'hover:bg-black/10 text-zinc-700'"
              title="下一曲"
              @click="ytMusicStore.nextTrack()"
            >
              <SkipForward class="size-3.5 fill-current" />
            </button>
          </div>
        </div>

        <!-- Row 3: Ambient Sound Mini Bar -->
        <div
          class="rounded-[16px] px-3 py-2 flex items-center justify-between gap-2 mb-2"
          :class="isDark ? 'bg-white/[0.08]' : 'bg-black/[0.045]'"
        >
          <button
            type="button"
            class="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
            @click="handleOpenAmbience"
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

        <!-- Row 4: Today Summary Pills -->
        <div class="grid grid-cols-2 gap-2 mb-2">
          <button
            type="button"
            class="rounded-[14px] px-2.5 py-1.5 flex items-center justify-between gap-2 transition-colors cursor-pointer"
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
            class="rounded-[14px] px-2.5 py-1.5 flex items-center justify-between gap-2 transition-colors cursor-pointer"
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

        <!-- Row 5: Recent Opened Apps -->
        <div
          v-if="recentApps.length > 0"
          class="rounded-[16px] px-2.5 py-2 mb-2"
          :class="isDark ? 'bg-white/[0.08]' : 'bg-black/[0.045]'"
        >
          <div class="flex items-center gap-1 text-[10px] font-medium opacity-65 px-0.5 mb-1.5">
            <Clock class="size-3" />
            <span>最近打开</span>
          </div>
          <div class="grid grid-cols-4 gap-1.5">
            <button
              v-for="app in recentApps"
              :key="app.viewId"
              type="button"
              class="flex flex-col items-center gap-1 group cursor-pointer"
              @click="handleOpenRecent(app.viewId)"
            >
              <span class="size-8 rounded-[9px] overflow-hidden shadow-sm transition-transform group-hover:scale-105 group-active:scale-95">
                <IosAppIcon :plugin-id="app.pluginId" size="md" />
              </span>
              <span class="text-[10px] leading-tight truncate max-w-full opacity-80">
                {{ app.name }}
              </span>
            </button>
          </div>
        </div>

        <!-- Row 5.5: Quick Theme Packs -->
        <div
          class="rounded-[18px] p-2"
          :class="isDark ? 'bg-white/[0.08]' : 'bg-black/[0.045]'"
        >
          <div class="flex items-center gap-1 text-[10px] font-medium opacity-65 px-0.5 mb-1.5">
            <Palette class="size-3" />
            <span>主题包快切</span>
          </div>
          <div class="grid grid-cols-3 gap-1.5">
            <button
              v-for="pack in THEME_PACK_PRESETS"
              :key="pack.id"
              type="button"
              class="h-7 px-1.5 rounded-xl flex items-center gap-1.5 text-[10px] font-medium transition-all cursor-pointer truncate"
              :class="
                wallpaperStore.config.iconStyle === pack.apply.iconStyle &&
                wallpaperStore.config.widgetTheme === pack.apply.widgetTheme &&
                wallpaperStore.config.accentColor.toLowerCase() === pack.apply.accentColor.toLowerCase()
                  ? isDark
                    ? 'bg-white/20 text-white ring-1 ring-white/30'
                    : 'bg-zinc-900/12 text-zinc-950 ring-1 ring-zinc-900/20'
                  : isDark
                    ? 'bg-white/[0.05] hover:bg-white/[0.12] text-white/80'
                    : 'bg-black/[0.03] hover:bg-black/[0.07] text-zinc-700'
              "
              @click="wallpaperStore.applyThemePack(pack.id); toast.success(`已切换「${pack.name}」`)"
            >
              <span
                class="size-3 rounded-full shrink-0 border border-white/30"
                :style="{ background: `linear-gradient(135deg, ${pack.swatch[0]}, ${pack.swatch[1]})` }"
              />
              <span class="truncate">{{ pack.name }}</span>
            </button>
          </div>
        </div>

        <!-- Row 6: Footer (Plugin Store + Keyboard Shortcuts) -->
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            class="h-8 rounded-[14px] px-2.5 inline-flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer"
            :class="isDark ? 'bg-white/[0.08] hover:bg-white/[0.14] text-white/85' : 'bg-black/[0.045] hover:bg-black/[0.08] text-zinc-700'"
            @click="emit('close'); emit('openPluginStore')"
          >
            <Blocks class="size-3.5" />
            <span>插件中心</span>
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
