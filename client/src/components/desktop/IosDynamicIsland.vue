<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue';
import {
  X,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Info,
  Loader2,
  WifiOff,
  RefreshCw,
} from 'lucide-vue-next';
import {
  activeIslandToast,
  dismissIslandToast,
  isNetworkOffline,
  pwaUpdateAvailable,
  applyPwaUpdate,
  dismissPwaUpdate,
  hasDynamicIslandLiveActivity,
  liveActivityEverActivated,
} from '@/stores/island-toast';

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const IosDynamicIslandLiveActivities = defineAsyncComponent(
  () => import('./IosDynamicIslandLiveActivities.vue')
);

const hasLiveActivity = hasDynamicIslandLiveActivity;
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

          <!-- Lazy-loaded Live Activities (YT Music / Pomodoro / Ambience / EyeCare / Stopwatch) -->
          <IosDynamicIslandLiveActivities
            v-if="liveActivityEverActivated && hasLiveActivity"
            @open-app="emit('openApp', $event)"
          />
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
</style>
