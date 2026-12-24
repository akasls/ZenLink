<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  ListMusic,
  Loader2,
  Volume2,
  VolumeX,
  Moon,
  Repeat,
  Repeat1,
  Shuffle,
  Music,
  Trash2,
  ChevronUp,
  ChevronDown,
  Check,
  X,
} from 'lucide-vue-next';
import { useYtMusicStore, type YtTrack } from '@/stores/ytmusic';

const props = defineProps<{
  nowPlayingOpen: boolean;
  isThumbOk: (url?: string) => boolean;
}>();

const emit = defineEmits<{
  toggleNowPlaying: [];
  toggleFav: [track: YtTrack];
  thumbFailed: [url?: string];
}>();

const music = useYtMusicStore();

const activeDockMenu = ref<'none' | 'queue' | 'sleep'>('none');
const dockMenuRef = ref<HTMLElement | null>(null);
const dockMenuTriggersRef = ref<HTMLElement | null>(null);

const SLEEP_OPTIONS: Array<{ label: string; value: 0 | 'end-of-track' | number }> = [
  { label: '关闭定时', value: 0 },
  { label: '播完当前曲目', value: 'end-of-track' },
  { label: '15 分钟', value: 15 },
  { label: '30 分钟', value: 30 },
  { label: '45 分钟', value: 45 },
  { label: '60 分钟', value: 60 },
];

function selectSleepOption(val: 0 | 'end-of-track' | number) {
  music.setSleepTimer(val);
  activeDockMenu.value = 'none';
}

// Smooth Pointer-Events scrubber state
const progressBarRef = ref<HTMLDivElement | null>(null);
const isScrubbing = ref(false);
const scrubTime = ref(0);
const hoverTime = ref<number | null>(null);
const hoverPercent = ref(0);

const displayCurrentTime = computed(() => (isScrubbing.value ? scrubTime.value : music.currentTime));

const progressPercent = computed(() =>
  music.duration > 0 ? Math.max(0, Math.min(100, (displayCurrentTime.value / music.duration) * 100)) : 0
);

const bufferedPercent = computed(() =>
  music.duration > 0 ? Math.max(0, Math.min(100, (music.bufferedEnd / music.duration) * 100)) : 0
);

function calcRatioFromPointer(e: PointerEvent): number {
  const bar = progressBarRef.value;
  if (!bar) return 0;
  const rect = bar.getBoundingClientRect();
  return Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
}

function onProgressPointerDown(e: PointerEvent) {
  if (music.duration <= 0) return;
  const bar = progressBarRef.value;
  if (bar && typeof bar.setPointerCapture === 'function') {
    try {
      bar.setPointerCapture(e.pointerId);
    } catch {}
  }
  isScrubbing.value = true;
  const ratio = calcRatioFromPointer(e);
  scrubTime.value = ratio * music.duration;
  hoverPercent.value = ratio * 100;
  hoverTime.value = scrubTime.value;
}

function onProgressPointerMove(e: PointerEvent) {
  if (music.duration <= 0) return;
  const ratio = calcRatioFromPointer(e);
  hoverPercent.value = ratio * 100;
  hoverTime.value = ratio * music.duration;
  if (isScrubbing.value) {
    scrubTime.value = ratio * music.duration;
  }
}

function onProgressPointerUp(e: PointerEvent) {
  if (!isScrubbing.value) return;
  const bar = progressBarRef.value;
  if (bar && typeof bar.releasePointerCapture === 'function') {
    try {
      bar.releasePointerCapture(e.pointerId);
    } catch {}
  }
  const target = music.duration > 0 ? calcRatioFromPointer(e) * music.duration : 0;
  isScrubbing.value = false;
  music.seek(target);
}

function onProgressPointerLeave() {
  if (!isScrubbing.value) {
    hoverTime.value = null;
  }
}

function onVolumeInput(e: Event) {
  const val = Number((e.target as HTMLInputElement).value);
  if (!Number.isFinite(val)) return;
  music.setVolume(val);
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function onDocumentPointerDown(e: PointerEvent) {
  if (activeDockMenu.value === 'none') return;
  const target = e.target as Node | null;
  if (!target) return;
  if (dockMenuRef.value?.contains(target)) return;
  if (dockMenuTriggersRef.value?.contains(target)) return;
  activeDockMenu.value = 'none';
}

function closeMenus() {
  activeDockMenu.value = 'none';
}

function hasOpenMenu(): boolean {
  return activeDockMenu.value !== 'none';
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown, true);
});

onUnmounted(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
});

defineExpose({
  closeMenus,
  hasOpenMenu,
});
</script>

<template>
  <!-- Floating Rounded Capsule Player Dock (Signature Music Player Look) -->
  <div class="relative z-30 px-3 sm:px-4 pb-3 pt-1 shrink-0">
    <footer class="relative rounded-2xl bg-[#1a1720]/92 ring-1 ring-white/[0.1] shadow-2xl shadow-black/50 backdrop-blur-2xl overflow-visible">
      <!-- Top-Edge Full-Width Interactive Scrubber -->
      <div
        ref="progressBarRef"
        class="relative h-3 -mt-1.5 px-3 flex items-center cursor-pointer group/scrubber touch-none"
        @pointerdown="onProgressPointerDown"
        @pointermove="onProgressPointerMove"
        @pointerup="onProgressPointerUp"
        @pointercancel="onProgressPointerUp"
        @pointerleave="onProgressPointerLeave"
      >
        <div
          v-if="hoverTime !== null && music.duration > 0"
          class="pointer-events-none absolute -top-6 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/90 border border-white/12 text-[10px] font-mono tabular-nums text-white whitespace-nowrap shadow"
          :style="{ left: `${Math.max(4, Math.min(96, hoverPercent))}%` }"
        >
          {{ formatTime(hoverTime) }}
        </div>
        <div class="relative w-full h-[3px] group-hover/scrubber:h-[5px] rounded-full bg-white/12 transition-all">
          <div
            class="absolute inset-y-0 left-0 rounded-full bg-white/22"
            :style="{ width: `${bufferedPercent}%` }"
          />
          <div
            class="absolute inset-y-0 left-0 rounded-full bg-[#fa2d48]"
            :style="{ width: `${progressPercent}%` }"
          />
          <div
            v-if="music.duration > 0"
            class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-3 rounded-full bg-white shadow transition-opacity"
            :class="isScrubbing ? 'opacity-100 scale-110' : 'opacity-0 group-hover/scrubber:opacity-100'"
            :style="{ left: `${progressPercent}%` }"
          />
        </div>
      </div>

      <div class="px-3.5 sm:px-4 pt-1 pb-2.5 flex items-center justify-between gap-2 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center sm:gap-4">
        <!-- Left: Clickable Album Art + Track Info (Tightly Paired with Heart) -->
        <div class="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial sm:justify-self-start sm:max-w-full">
          <button
            type="button"
            class="group/np flex items-center gap-2.5 min-w-0 max-w-full text-left cursor-pointer focus-visible:outline-none"
            :title="props.nowPlayingOpen ? '收起歌词播放页' : '打开歌词播放页'"
            :aria-label="props.nowPlayingOpen ? '收起歌词播放页' : '打开歌词播放页'"
            @click="emit('toggleNowPlaying')"
          >
            <div class="relative size-10 rounded-xl overflow-hidden bg-white/[0.07] shrink-0 flex items-center justify-center ring-1 ring-white/10 shadow">
              <img
                v-if="props.isThumbOk(music.currentTrack?.thumbnail)"
                :src="music.currentTrack!.thumbnail"
                :alt="music.currentTrack!.title"
                referrerpolicy="no-referrer"
                class="w-full h-full object-cover"
                :class="/hqdefault\.jpg/i.test(music.currentTrack?.thumbnail || '') ? 'scale-[1.36]' : ''"
                @error="emit('thumbFailed', music.currentTrack!.thumbnail)"
              />
              <Music v-else class="size-4 text-white/35" />
              <div
                v-if="music.currentTrack"
                class="absolute inset-0 bg-black/50 opacity-0 group-hover/np:opacity-100 transition-opacity flex items-center justify-center text-white"
              >
                <ChevronDown v-if="props.nowPlayingOpen" class="size-4" />
                <ChevronUp v-else class="size-4" />
              </div>
            </div>
            <div class="min-w-0">
              <div class="text-xs font-medium text-white/95 truncate group-hover/np:text-white transition-colors">
                {{ music.currentTrack?.title || '未在播放' }}
              </div>
              <div class="text-[11px] text-white/45 truncate group-hover/np:text-white/65 transition-colors">
                {{ music.errorMsg || music.currentTrack?.artist || '点击任意歌曲播放' }}
              </div>
            </div>
          </button>
          <button
            v-if="music.currentTrack"
            type="button"
            class="hidden sm:flex size-7 items-center justify-center shrink-0 transition-all active:scale-90 cursor-pointer"
            :class="music.isFavorite(music.currentTrack.videoId) ? 'text-[#fa2d48]' : 'text-white/40 hover:text-white'"
            :title="music.isFavorite(music.currentTrack.videoId) ? '取消收藏' : '收藏'"
            @click="emit('toggleFav', music.currentTrack)"
          >
            <Heart class="size-3.5" :class="music.isFavorite(music.currentTrack.videoId) ? 'fill-current' : ''" />
          </button>
        </div>

        <!-- Center: Transport Controls + Timestamps -->
        <div class="flex items-center gap-1.5 sm:gap-2.5 shrink-0 sm:justify-self-center">
          <button
            type="button"
            class="hidden sm:flex size-7 items-center justify-center text-white/50 hover:text-white active:scale-90 cursor-pointer transition-all"
            :title="music.repeatMode === 'one' ? '单曲循环' : music.repeatMode === 'shuffle' ? '随机播放' : '列表循环'"
            @click="music.cycleRepeatMode()"
          >
            <Repeat1 v-if="music.repeatMode === 'one'" class="size-3.5 text-[#ff6478]" />
            <Shuffle v-else-if="music.repeatMode === 'shuffle'" class="size-3.5 text-[#ff6478]" />
            <Repeat v-else class="size-3.5" />
          </button>
          <button
            type="button"
            class="size-7 sm:size-8 flex items-center justify-center text-white/85 hover:text-white active:scale-90 cursor-pointer transition-all"
            title="上一曲 (Shift+←)"
            @click="music.prevTrack()"
          >
            <SkipBack class="size-3.5 sm:size-4 fill-current" />
          </button>
          <button
            type="button"
            class="size-9 rounded-full bg-[#fa2d48] hover:bg-[#ff3b56] text-white flex items-center justify-center shadow-lg shadow-[#fa2d48]/25 active:scale-95 transition-all cursor-pointer"
            :title="music.playing ? '暂停 (Space)' : '播放 (Space)'"
            @click="music.togglePlay()"
          >
            <Loader2 v-if="music.loadingTrack" class="size-4 animate-spin" />
            <Pause v-else-if="music.playing" class="size-4 fill-current" />
            <Play v-else class="size-4 fill-current ml-0.5" />
          </button>
          <button
            type="button"
            class="size-7 sm:size-8 flex items-center justify-center text-white/85 hover:text-white active:scale-90 cursor-pointer transition-all"
            title="下一曲 (Shift+→)"
            @click="music.nextTrack()"
          >
            <SkipForward class="size-3.5 sm:size-4 fill-current" />
          </button>
          <span class="hidden md:inline text-[10.5px] font-mono tabular-nums text-white/40 ml-1 whitespace-nowrap">
            {{ formatTime(displayCurrentTime) }} / {{ formatTime(music.duration) }}
          </span>
        </div>

        <!-- Right: Queue, Sleep Timer & Volume -->
        <div class="flex items-center gap-1 sm:gap-1.5 shrink-0 sm:justify-self-end">
          <div ref="dockMenuTriggersRef" class="flex items-center gap-1.5">
            <button
              type="button"
              class="h-7 px-1 inline-flex items-center gap-1 text-[11px] active:scale-95 transition-all cursor-pointer"
              :class="
                activeDockMenu === 'queue'
                  ? 'text-[#ff6478] font-medium'
                  : 'text-white/60 hover:text-white'
              "
              title="播放队列"
              aria-label="播放队列"
              @click.stop="activeDockMenu = activeDockMenu === 'queue' ? 'none' : 'queue'"
            >
              <ListMusic class="size-3.5 shrink-0" />
              <span class="font-mono tabular-nums">{{ music.queue.length }}</span>
            </button>

            <button
              type="button"
              class="h-7 px-1 inline-flex items-center gap-1 text-[11px] active:scale-95 transition-all cursor-pointer"
              :class="
                music.sleepMode !== 'off' || activeDockMenu === 'sleep'
                  ? 'text-[#ff6478] font-medium'
                  : 'text-white/60 hover:text-white'
              "
              :title="music.sleepLabel ? `睡眠定时：${music.sleepLabel}` : '睡眠定时'"
              aria-label="睡眠定时"
              @click.stop="activeDockMenu = activeDockMenu === 'sleep' ? 'none' : 'sleep'"
            >
              <Moon class="size-3.5 shrink-0" />
              <span v-if="music.sleepLabel" class="hidden sm:inline font-mono tabular-nums whitespace-nowrap">{{ music.sleepLabel }}</span>
            </button>
          </div>

          <div class="hidden sm:flex items-center gap-1.5 w-24 ml-1">
            <button
              type="button"
              class="size-7 flex items-center justify-center text-white/60 hover:text-white active:scale-90 cursor-pointer shrink-0 transition-all"
              :title="music.muted || music.volume === 0 ? '取消静音 (M)' : '静音 (M)'"
              :aria-label="music.muted || music.volume === 0 ? '取消静音' : '静音'"
              @click="music.toggleMute()"
            >
              <VolumeX v-if="music.muted || music.volume === 0" class="size-3.5 text-[#ff6478]" />
              <Volume2 v-else class="size-3.5" />
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.02"
              :value="music.muted ? 0 : music.volume"
              aria-label="音量"
              class="w-16 h-1 accent-[#fa2d48] cursor-pointer opacity-85 hover:opacity-100"
              @input="onVolumeInput"
            />
          </div>
        </div>
      </div>

      <!-- Refined Frosted Glass Play Queue Panel (Soft Highlight, Mini Covers, Click-Outside Auto-Close) -->
      <div
        v-if="activeDockMenu === 'queue'"
        ref="dockMenuRef"
        class="absolute right-0 bottom-[calc(100%+10px)] z-40 w-72 sm:w-80 rounded-2xl bg-[#16131c]/90 backdrop-blur-2xl ring-1 ring-white/[0.11] p-2.5 text-white shadow-[0_20px_50px_rgba(0,0,0,0.65)] space-y-2"
        @click.stop
      >
        <div class="flex items-center justify-between px-1.5 pt-0.5">
          <span class="text-xs font-medium text-white/80">播放队列 · {{ music.queue.length }}</span>
          <button
            v-if="music.queue.length > 1"
            type="button"
            class="text-[11px] text-white/45 hover:text-[#ff6478] inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="music.clearUpcomingQueue()"
          >
            <Trash2 class="size-3" />
            <span>清空待播</span>
          </button>
        </div>
        <div v-if="music.queue.length === 0" class="py-6 text-center text-xs text-white/45">
          播放队列为空
        </div>
        <div v-else class="max-h-72 overflow-y-auto space-y-1 pr-0.5">
          <div
            v-for="(qt, qi) in music.queue"
            :key="`${qt.videoId}-${qi}`"
            class="group/q flex items-center gap-2.5 px-2 py-1.5 rounded-xl cursor-pointer transition-colors"
            :class="
              qi === music.currentIndex
                ? 'bg-white/[0.09] ring-1 ring-white/[0.08]'
                : 'hover:bg-white/[0.05]'
            "
            @click="music.playOrToggleTrack(qt)"
          >
            <div class="relative size-8 rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
              <img
                v-if="props.isThumbOk(qt.thumbnail)"
                :src="qt.thumbnail"
                :alt="qt.title"
                referrerpolicy="no-referrer"
                class="w-full h-full object-cover"
                @error="emit('thumbFailed', qt.thumbnail)"
              />
              <Music v-else class="size-3.5 text-white/35" />
              <div
                v-if="qi === music.currentIndex && music.playing"
                class="absolute inset-0 bg-black/45 flex items-center justify-center"
              >
                <span class="inline-flex items-end gap-[1.5px] h-2.5">
                  <span class="w-[2px] h-1.5 bg-[#fa2d48] rounded-full animate-pulse" />
                  <span class="w-[2px] h-2.5 bg-[#fa2d48] rounded-full animate-pulse [animation-delay:120ms]" />
                  <span class="w-[2px] h-2 bg-[#fa2d48] rounded-full animate-pulse [animation-delay:240ms]" />
                </span>
              </div>
            </div>
            <div class="min-w-0 flex-1">
              <div
                class="text-xs truncate"
                :class="qi === music.currentIndex ? 'text-[#ff6478] font-medium' : 'text-white/85'"
              >
                {{ qt.title }}
              </div>
              <div class="text-[10px] text-white/40 truncate">{{ qt.artist }}</div>
            </div>
            <button
              type="button"
              class="size-6 rounded-lg flex items-center justify-center shrink-0 opacity-70 group-hover/q:opacity-100 text-white/40 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
              title="移出队列"
              @click.stop="music.removeFromQueue(qi)"
            >
              <X class="size-3" />
            </button>
          </div>
        </div>
      </div>

      <!-- Refined Frosted Glass Sleep Timer Panel -->
      <div
        v-if="activeDockMenu === 'sleep'"
        ref="dockMenuRef"
        class="absolute right-0 sm:right-24 bottom-[calc(100%+10px)] z-40 w-44 rounded-2xl bg-[#16131c]/90 backdrop-blur-2xl ring-1 ring-white/[0.11] p-1.5 text-white shadow-[0_20px_50px_rgba(0,0,0,0.65)] space-y-0.5"
        @click.stop
      >
        <div class="px-2.5 py-1 text-[11px] font-medium text-white/45">睡眠定时</div>
        <button
          v-for="opt in SLEEP_OPTIONS"
          :key="String(opt.value)"
          type="button"
          class="w-full text-left px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer"
          :class="
            (opt.value === 0 && music.sleepMode === 'off') ||
            (opt.value === 'end-of-track' && music.sleepMode === 'end-of-track')
              ? 'bg-white/[0.1] text-white font-medium'
              : 'text-white/75 hover:bg-white/[0.06] hover:text-white'
          "
          @click="selectSleepOption(opt.value)"
        >
          <span>{{ opt.label }}</span>
          <Check
            v-if="
              (opt.value === 0 && music.sleepMode === 'off') ||
              (opt.value === 'end-of-track' && music.sleepMode === 'end-of-track')
            "
            class="size-3.5 text-[#ff6478]"
          />
        </button>
      </div>
    </footer>
  </div>
</template>
