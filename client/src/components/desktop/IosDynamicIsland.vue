<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Headphones,
  Pause,
  Play,
  SkipForward,
  Music,
  Eye,
  Timer,
  Flame,
  X,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Info,
  Loader2,
  WifiOff,
  RefreshCw,
} from 'lucide-vue-next';
import { useAmbienceStore } from '@/stores/ambience';
import { useEyeCareStore } from '@/stores/eyecare';
import { useStopwatchStore } from '@/stores/stopwatch';
import { usePomodoroStore } from '@/stores/pomodoro';
import { useYtMusicStore } from '@/stores/ytmusic';
import {
  activeIslandToast,
  dismissIslandToast,
  isNetworkOffline,
  pwaUpdateAvailable,
  applyPwaUpdate,
  dismissPwaUpdate,
} from '@/stores/island-toast';

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const ambienceStore = useAmbienceStore();
const eyeCareStore = useEyeCareStore();
const stopwatchStore = useStopwatchStore();
const pomodoroStore = usePomodoroStore();
const ytMusicStore = useYtMusicStore();
const ytCoverError = ref(false);
watch(() => ytMusicStore.currentTrack?.videoId, () => {
  ytCoverError.value = false;
});

const runningTimer = computed(() => stopwatchStore.timers.find((t) => t.running) ?? null);

const swText = computed(() => {
  const totalSec = Math.floor(stopwatchStore.swElapsedMs / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
});

const runningTimerText = computed(() => {
  const t = runningTimer.value;
  if (!t) return '';
  const m = Math.floor(t.remainingSec / 60);
  const s = t.remainingSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
});

const hasLiveActivity = computed(
  () =>
    Boolean(ytMusicStore.currentTrack && (ytMusicStore.playing || ytMusicStore.loadingTrack)) ||
    pomodoroStore.running ||
    ambienceStore.playing ||
    eyeCareStore.reminderActive ||
    stopwatchStore.swRunning ||
    Boolean(runningTimer.value)
);

const hasSystemBanner = computed(() => isNetworkOffline.value || pwaUpdateAvailable.value);

const hasActivity = computed(
  () => Boolean(activeIslandToast.value) || hasSystemBanner.value || hasLiveActivity.value
);

function handleToastAction() {
  const item = activeIslandToast.value;
  if (!item?.action) return;
  const fn = item.action.onClick;
  dismissIslandToast(item.id);
  fn();
}
function openAmbienceView() {
  try {
    localStorage.setItem('zl_suite_tool_pomodoro', 'ambience');
  } catch {}
  emit('openApp', 'pomodoro');
  setTimeout(() => {
    window.dispatchEvent(
      new CustomEvent('zenlink:suite-select', {
        detail: { suiteKey: 'pomodoro', toolId: 'ambience' },
      })
    );
  }, 40);
}
</script>

<template>
  <Teleport to="body">
    <div class="fixed top-2 left-1/2 -translate-x-1/2 z-[130] pointer-events-none flex justify-center w-max max-w-[calc(100vw-24px)]">
      <Transition name="ios-island">
        <div
          v-if="hasActivity"
          class="pointer-events-auto inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#0b0b0d]/95 text-white ring-1 ring-white/15 shadow-[0_12px_32px_-6px_rgba(0,0,0,0.62)] backdrop-blur-2xl select-none max-w-full overflow-hidden"
          role="status"
          aria-live="polite"
          aria-label="灵动岛"
        >
          <!-- Toast Notification Priority Pill -->
          <div
            v-if="activeIslandToast"
            class="inline-flex items-center gap-2 min-w-0"
          >
            <div
              class="inline-flex items-center gap-2 min-w-0 cursor-pointer"
              @click="dismissIslandToast(activeIslandToast.id)"
            >
              <CheckCircle2 v-if="activeIslandToast.type === 'success'" class="size-3.5 text-emerald-400 shrink-0" />
              <AlertCircle v-else-if="activeIslandToast.type === 'error'" class="size-3.5 text-rose-400 shrink-0" />
              <AlertTriangle v-else-if="activeIslandToast.type === 'warning'" class="size-3.5 text-amber-400 shrink-0" />
              <Loader2 v-else-if="activeIslandToast.type === 'loading'" class="size-3.5 text-sky-400 animate-spin shrink-0" />
              <Info v-else class="size-3.5 text-sky-400 shrink-0" />
              <span class="text-[12px] font-medium text-white/95 truncate max-w-[220px] sm:max-w-[340px]">
                {{ activeIslandToast.message }}
              </span>
            </div>
            <button
              v-if="activeIslandToast.action"
              type="button"
              class="px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[11px] font-semibold text-white transition-colors cursor-pointer shrink-0"
              @click.stop="handleToastAction"
            >
              {{ activeIslandToast.action.label }}
            </button>
          </div>

          <span
            v-if="activeIslandToast && (hasSystemBanner || hasLiveActivity)"
            class="w-px h-3 bg-white/15 shrink-0"
          />

          <!-- Network Offline Persistent Pill -->
          <div
            v-if="isNetworkOffline"
            class="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-amber-300 shrink-0"
            title="当前处于离线状态，恢复联网后将自动提示"
          >
            <WifiOff class="size-3.5 shrink-0" />
            <span>网络已断开</span>
          </div>

          <span
            v-if="isNetworkOffline && (pwaUpdateAvailable || hasLiveActivity)"
            class="w-px h-3 bg-white/15 shrink-0"
          />

          <!-- PWA New Version Update Pill -->
          <div
            v-if="pwaUpdateAvailable"
            class="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-sky-300 shrink-0"
          >
            <RefreshCw class="size-3 shrink-0" />
            <span>发现新版本</span>
            <button
              type="button"
              class="px-2 py-0.5 rounded-full bg-sky-500/25 hover:bg-sky-500/35 text-[10.5px] font-semibold text-sky-100 transition-colors cursor-pointer shrink-0"
              @click="applyPwaUpdate"
            >
              立即刷新
            </button>
            <button
              type="button"
              class="size-4 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 hover:text-white transition-colors cursor-pointer shrink-0"
              title="稍后提醒"
              aria-label="稍后提醒"
              @click="dismissPwaUpdate"
            >
              <X class="size-2.5" />
            </button>
          </div>

          <span
            v-if="pwaUpdateAvailable && hasLiveActivity"
            class="w-px h-3 bg-white/15 shrink-0"
          />

          <!-- 0.0 YouTube Music Live Activity -->
          <div
            v-if="ytMusicStore.currentTrack && (ytMusicStore.playing || ytMusicStore.loadingTrack)"
            class="inline-flex items-center gap-1.5 min-w-0"
          >
            <button
              type="button"
              class="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-300 hover:text-rose-200 cursor-pointer transition-colors min-w-0"
              title="打开 YouTube Music"
              @click="emit('openApp', 'ytmusic')"
            >
              <img
                v-if="!ytCoverError && ytMusicStore.currentTrack.thumbnail"
                :src="ytMusicStore.currentTrack.thumbnail"
                alt=""
                class="size-4 rounded-sm object-cover shrink-0"
                @error="ytCoverError = true"
              />
              <span
                v-else
                class="size-4 rounded-sm bg-rose-500/25 text-rose-300 flex items-center justify-center shrink-0"
              >
                <Music class="size-2.5" />
              </span>
              <span class="truncate max-w-[110px] sm:max-w-[160px] text-white/95">
                {{ ytMusicStore.currentTrack.title }}
              </span>
              <span v-if="ytMusicStore.playing" class="inline-flex items-end gap-[2px] h-3 shrink-0" aria-hidden="true">
                <span class="w-[2px] bg-rose-400 rounded-full island-bar-1" />
                <span class="w-[2px] bg-rose-300 rounded-full island-bar-2" />
                <span class="w-[2px] bg-rose-400 rounded-full island-bar-3" />
              </span>
              <Music v-else class="size-3 shrink-0 animate-pulse" />
            </button>
            <button
              type="button"
              class="size-5 rounded-full bg-white/12 hover:bg-white/22 flex items-center justify-center text-white cursor-pointer transition-colors shrink-0"
              :title="ytMusicStore.playing ? '暂停音乐' : '播放音乐'"
              @click="ytMusicStore.togglePlay()"
            >
              <Pause v-if="ytMusicStore.playing" class="size-2.5 fill-current" />
              <Play v-else class="size-2.5 fill-current" />
            </button>
            <button
              type="button"
              class="size-5 rounded-full bg-white/12 hover:bg-white/22 flex items-center justify-center text-white cursor-pointer transition-colors shrink-0"
              title="下一曲"
              @click="ytMusicStore.nextTrack()"
            >
              <SkipForward class="size-2.5 fill-current" />
            </button>
          </div>

          <span
            v-if="ytMusicStore.currentTrack && (ytMusicStore.playing || ytMusicStore.loadingTrack) && (pomodoroStore.running || ambienceStore.playing || eyeCareStore.reminderActive || stopwatchStore.swRunning || runningTimer)"
            class="w-px h-3 bg-white/15 shrink-0"
          />

          <!-- 0. Pomodoro Live Activity -->
      <div v-if="pomodoroStore.running" class="inline-flex items-center gap-1.5">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-400 hover:text-rose-300 cursor-pointer transition-colors tabular-nums"
          title="打开番茄专注"
          @click="emit('openApp', 'pomodoro')"
        >
          <Flame class="size-3.5 shrink-0" />
          <span class="font-mono font-semibold">{{ pomodoroStore.formattedTime }}</span>
        </button>
        <button
          type="button"
          class="size-5 rounded-full bg-white/12 hover:bg-white/22 flex items-center justify-center text-white cursor-pointer transition-colors shrink-0"
          title="暂停番茄钟"
          aria-label="暂停番茄钟"
          @click="pomodoroStore.toggleRun()"
        >
          <Pause class="size-2.5 fill-current" />
        </button>
      </div>

      <span
        v-if="pomodoroStore.running && (ambienceStore.playing || eyeCareStore.reminderActive || stopwatchStore.swRunning || runningTimer)"
        class="w-px h-3 bg-white/15 shrink-0"
      />

      <!-- 1. Ambience Soundscape Live Activity -->
      <div v-if="ambienceStore.playing" class="inline-flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-[11px] font-medium text-sky-300 hover:text-sky-200 cursor-pointer transition-colors"
          title="打开白噪音混音台"
          @click="openAmbienceView"
        >
          <Headphones class="size-3.5 shrink-0" />
          <span class="hidden md:inline truncate max-w-[72px]">白噪音</span>
          <span class="inline-flex items-end gap-[2px] h-3" aria-hidden="true">
            <span class="w-[2px] bg-sky-400 rounded-full island-bar-1" />
            <span class="w-[2px] bg-sky-300 rounded-full island-bar-2" />
            <span class="w-[2px] bg-sky-400 rounded-full island-bar-3" />
          </span>
        </button>
        <button
          type="button"
          class="size-5 rounded-full bg-white/12 hover:bg-white/22 flex items-center justify-center text-white cursor-pointer transition-colors shrink-0"
          title="暂停白噪音"
          aria-label="暂停白噪音"
          @click="ambienceStore.togglePlay()"
        >
          <Pause v-if="ambienceStore.playing" class="size-2.5 fill-current" />
          <Play v-else class="size-2.5 fill-current" />
        </button>
      </div>

      <!-- Divider -->
      <span
        v-if="ambienceStore.playing && (eyeCareStore.reminderActive || stopwatchStore.swRunning || runningTimer)"
        class="w-px h-3 bg-white/15 shrink-0"
      />

      <!-- 2. Eye-Care 20-20-20 Live Activity -->
      <div v-if="eyeCareStore.reminderActive" class="inline-flex items-center gap-1">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-[11px] font-medium hover:opacity-90 cursor-pointer transition-opacity tabular-nums"
          :class="eyeCareStore.resting ? 'text-amber-300' : 'text-emerald-300'"
          title="打开护眼夜览"
          @click="emit('openApp', 'eye-care')"
        >
          <Eye class="size-3.5 shrink-0" />
          <span class="font-mono font-semibold">{{ eyeCareStore.formattedRemaining }}</span>
        </button>
        <button
          type="button"
          class="size-4 rounded-full bg-white/10 hover:bg-white/22 flex items-center justify-center text-white/75 hover:text-white cursor-pointer transition-colors shrink-0"
          title="停止护眼提醒"
          aria-label="停止护眼提醒"
          @click="eyeCareStore.toggleReminder()"
        >
          <X class="size-2.5" />
        </button>
      </div>

      <!-- Divider -->
      <span
        v-if="eyeCareStore.reminderActive && (stopwatchStore.swRunning || runningTimer)"
        class="w-px h-3 bg-white/15 shrink-0"
      />

      <!-- 3. Stopwatch / Multi-Timer Live Activity -->
      <button
        v-if="stopwatchStore.swRunning || runningTimer"
        type="button"
        class="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-300 hover:text-amber-200 cursor-pointer transition-colors tabular-nums"
        title="打开秒表与计时器"
        @click="emit('openApp', 'stopwatch-timer')"
      >
        <Timer class="size-3.5 shrink-0" />
        <span class="font-mono font-semibold">
          {{ runningTimer ? runningTimerText : swText }}
        </span>
      </button>
        </div>
      </Transition>
    </div>
  </Teleport>
</template>

<style scoped>
.ios-island-enter-active,
.ios-island-leave-active {
  transition:
    opacity 0.28s cubic-bezier(0.32, 0.72, 0, 1),
    transform 0.32s cubic-bezier(0.32, 0.72, 0, 1);
}
.ios-island-enter-from,
.ios-island-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.88);
}

@keyframes islandWave {
  0%, 100% { height: 4px; }
  50% { height: 11px; }
}
.island-bar-1 { height: 6px; animation: islandWave 0.9s ease-in-out infinite; }
.island-bar-2 { height: 10px; animation: islandWave 0.75s ease-in-out 0.2s infinite; }
.island-bar-3 { height: 5px; animation: islandWave 1.05s ease-in-out 0.35s infinite; }

@media (prefers-reduced-motion: reduce) {
  .island-bar-1,
  .island-bar-2,
  .island-bar-3 {
    animation: none;
  }
}
</style>
