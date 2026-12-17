<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Music, Play, Pause, SkipBack, SkipForward, Loader2, Heart, Lock } from 'lucide-vue-next';
import { useYtMusicStore } from '@/stores/ytmusic';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import type { WidgetSize } from '@/plugins/types';

defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
}>();

const emit = defineEmits<{ openApp: [viewId: string] }>();
const authStore = useAuthStore();
const siteStore = useSiteStore();
const music = useYtMusicStore();
const canAccess = computed(() => authStore.isLoggedIn || siteStore.ytmusicPublicEnabled);

const coverFailed = ref(false);
const failedUpcomingIds = ref<Record<string, boolean>>({});
const activeTrack = computed(() => music.currentTrack || music.queue[0] || music.curatedTracks[0] || null);

watch(
  () => activeTrack.value?.videoId,
  () => {
    coverFailed.value = false;
  }
);

const totalSec = computed(() => music.duration || activeTrack.value?.duration || 0);
const progressPct = computed(() => {
  if (totalSec.value <= 0) return 0;
  return Math.min(100, Math.max(0, (music.currentTime / totalSec.value) * 100));
});

const upcomingTracks = computed(() => {
  const list = music.queue.length > 0 ? music.queue : music.curatedTracks;
  if (list.length <= 1) return [];
  const curIdx = Math.max(0, music.currentIndex);
  return [...list.slice(curIdx + 1), ...list.slice(0, curIdx)].slice(0, 3);
});

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function handleSeekBarClick(e: MouseEvent) {
  if (totalSec.value <= 0) return;
  const el = e.currentTarget as HTMLElement;
  const rect = el.getBoundingClientRect();
  if (!rect.width) return;
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  music.seek(ratio * totalSec.value);
}
</script>

<template>
  <!-- 仅管理员可用锁态 -->
  <div
    v-if="!canAccess"
    class="h-full w-full flex flex-col items-center justify-center gap-1.5 p-3 select-none cursor-pointer relative overflow-hidden text-white text-center"
    style="background: linear-gradient(145deg, #2b1320 0%, #191421 55%, #121216 100%)"
    @click="emit('openApp', 'ytmusic')"
  >
    <span class="size-9 rounded-2xl bg-white/10 ring-1 ring-white/15 flex items-center justify-center text-rose-300">
      <Lock class="size-4" />
    </span>
    <div class="text-xs font-semibold text-white">YouTube Music</div>
    <div class="text-[10.5px] text-white/65">仅管理员可用 · 点击登录</div>
  </div>

  <!-- 2x1 紧凑单行播放器 -->
  <div
    v-else-if="size === '2x1'"
    class="h-full w-full flex items-center gap-2.5 px-3 py-2 select-none cursor-pointer relative overflow-hidden text-white"
    style="background: linear-gradient(135deg, #2b1320 0%, #191421 55%, #121216 100%)"
    @click="emit('openApp', 'ytmusic')"
  >
    <img
      v-if="activeTrack?.thumbnail && !coverFailed"
      :src="activeTrack.thumbnail"
      alt=""
      referrerpolicy="no-referrer"
      class="absolute inset-0 w-full h-full object-cover opacity-25 blur-xl scale-110 pointer-events-none"
      @error="coverFailed = true"
    />
    <div class="relative z-10 size-11 rounded-xl overflow-hidden bg-white/10 shrink-0 flex items-center justify-center shadow">
      <img
        v-if="activeTrack?.thumbnail && !coverFailed"
        :src="activeTrack.thumbnail"
        :alt="activeTrack.title"
        referrerpolicy="no-referrer"
        class="w-full h-full object-cover"
        @error="coverFailed = true"
      />
      <Music v-else class="size-5 text-white/65" />
    </div>
    <div class="relative z-10 min-w-0 flex-1">
      <div class="text-xs font-semibold text-white truncate">
        {{ activeTrack?.title || 'YouTube Music' }}
      </div>
      <div class="text-[10.5px] text-white/70 truncate mt-0.5">
        {{ activeTrack?.artist || '点击播放音乐' }}
      </div>
    </div>
    <div class="relative z-10 flex items-center gap-1 shrink-0" @click.stop>
      <button
        type="button"
        class="size-6 rounded-full bg-white/12 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
        title="上一曲"
        @click="music.prevTrack()"
      >
        <SkipBack class="size-3 fill-current" />
      </button>
      <button
        type="button"
        class="size-8 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow hover:scale-105 active:scale-95 transition-transform cursor-pointer"
        :title="music.playing ? '暂停' : '继续播放'"
        @click="music.togglePlay()"
      >
        <Loader2 v-if="music.loadingTrack" class="size-3.5 animate-spin" />
        <Pause v-else-if="music.playing" class="size-3.5 fill-current" />
        <Play v-else class="size-3.5 fill-current ml-0.5" />
      </button>
      <button
        type="button"
        class="size-6 rounded-full bg-white/12 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
        title="下一曲"
        @click="music.nextTrack()"
      >
        <SkipForward class="size-3 fill-current" />
      </button>
    </div>
  </div>

  <!-- 2x2 Apple Music 风格桌面迷你播放器（可直接续播/切歌/拖进度） -->
  <div
    v-else-if="size === '2x2'"
    class="h-full w-full flex flex-col justify-between p-3.5 select-none cursor-pointer relative overflow-hidden text-white"
    style="background: linear-gradient(145deg, #2b1320 0%, #191421 55%, #121216 100%)"
    @click="emit('openApp', 'ytmusic')"
  >
    <img
      v-if="activeTrack?.thumbnail && !coverFailed"
      :src="activeTrack.thumbnail"
      alt=""
      referrerpolicy="no-referrer"
      class="absolute inset-0 w-full h-full object-cover opacity-30 blur-2xl scale-125 pointer-events-none"
      @error="coverFailed = true"
    />
    <div
      class="absolute inset-0 pointer-events-none"
      style="background: linear-gradient(180deg, rgba(16, 12, 20, 0.25) 0%, rgba(12, 12, 16, 0.72) 100%)"
    />

    <!-- 顶部封面 + 曲目信息 -->
    <div class="relative z-10 flex items-center gap-2.5 min-w-0">
      <div class="size-12 rounded-xl overflow-hidden bg-white/10 shrink-0 flex items-center justify-center shadow-md ring-1 ring-white/15">
        <img
          v-if="activeTrack?.thumbnail && !coverFailed"
          :src="activeTrack.thumbnail"
          :alt="activeTrack.title"
          referrerpolicy="no-referrer"
          class="w-full h-full object-cover"
          @error="coverFailed = true"
        />
        <Music v-else class="size-5 text-white/65" />
      </div>
      <div class="min-w-0 flex-1">
        <div class="text-[13px] font-bold text-white truncate leading-snug">
          {{ activeTrack?.title || 'YouTube Music' }}
        </div>
        <div class="text-[11px] text-white/70 truncate mt-0.5">
          {{ activeTrack?.artist || '点击播放音乐' }}
        </div>
      </div>
    </div>

    <!-- 中部可点击进度条 -->
    <div class="relative z-10 space-y-1 my-1" @click.stop>
      <div
        class="h-1.5 w-full rounded-full bg-white/15 overflow-hidden cursor-pointer group"
        title="点击跳转进度"
        @click="handleSeekBarClick"
      >
        <div
          class="h-full rounded-full bg-gradient-to-r from-rose-400 to-white transition-all duration-200"
          :style="{ width: `${progressPct}%` }"
        />
      </div>
      <div class="flex items-center justify-between text-[9.5px] text-white/60 font-mono tabular-nums">
        <span>{{ fmtTime(music.currentTime) }}</span>
        <span>{{ totalSec > 0 ? fmtTime(totalSec) : activeTrack?.durationText || '--:--' }}</span>
      </div>
    </div>

    <!-- 底部完整播控按钮（上一首 / 播放暂停 / 下一首） -->
    <div class="relative z-10 flex items-center justify-center gap-3.5" @click.stop>
      <button
        type="button"
        class="size-7 rounded-full bg-white/12 hover:bg-white/25 text-white flex items-center justify-center active:scale-90 transition-all cursor-pointer"
        title="上一曲"
        @click="music.prevTrack()"
      >
        <SkipBack class="size-3.5 fill-current" />
      </button>
      <button
        type="button"
        class="size-9 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-transform cursor-pointer"
        :title="music.playing ? '暂停' : '继续播放'"
        @click="music.togglePlay()"
      >
        <Loader2 v-if="music.loadingTrack" class="size-4 animate-spin" />
        <Pause v-else-if="music.playing" class="size-4 fill-current" />
        <Play v-else class="size-4 fill-current ml-0.5" />
      </button>
      <button
        type="button"
        class="size-7 rounded-full bg-white/12 hover:bg-white/25 text-white flex items-center justify-center active:scale-90 transition-all cursor-pointer"
        title="下一曲"
        @click="music.nextTrack()"
      >
        <SkipForward class="size-3.5 fill-current" />
      </button>
    </div>
  </div>

  <!-- 4x2 左播放器 + 右待播队列 -->
  <div
    v-else
    class="h-full w-full grid grid-cols-12 select-none cursor-pointer relative overflow-hidden text-white"
    style="background: linear-gradient(145deg, #2b1320 0%, #191421 55%, #121216 100%)"
    @click="emit('openApp', 'ytmusic')"
  >
    <img
      v-if="activeTrack?.thumbnail && !coverFailed"
      :src="activeTrack.thumbnail"
      alt=""
      referrerpolicy="no-referrer"
      class="absolute inset-0 w-full h-full object-cover opacity-28 blur-2xl scale-125 pointer-events-none"
      @error="coverFailed = true"
    />
    <div
      class="absolute inset-0 pointer-events-none"
      style="background: linear-gradient(135deg, rgba(18, 12, 22, 0.35) 0%, rgba(12, 12, 16, 0.78) 100%)"
    />

    <!-- 左侧主播放器 -->
    <div class="relative z-10 col-span-7 p-3.5 flex flex-col justify-between min-w-0">
      <div class="flex items-center gap-3 min-w-0">
        <div class="size-14 rounded-xl overflow-hidden bg-white/10 shrink-0 flex items-center justify-center shadow-lg ring-1 ring-white/15">
          <img
            v-if="activeTrack?.thumbnail && !coverFailed"
            :src="activeTrack.thumbnail"
            :alt="activeTrack.title"
            referrerpolicy="no-referrer"
            class="w-full h-full object-cover"
            @error="coverFailed = true"
          />
          <Music v-else class="size-6 text-white/65" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="text-sm font-bold text-white truncate leading-snug">
            {{ activeTrack?.title || 'YouTube Music' }}
          </div>
          <div class="text-xs text-white/70 truncate mt-0.5">
            {{ activeTrack?.artist || '点击播放音乐' }}
          </div>
        </div>
      </div>

      <div class="space-y-1.5" @click.stop>
        <div
          class="h-1.5 w-full rounded-full bg-white/15 overflow-hidden cursor-pointer"
          @click="handleSeekBarClick"
        >
          <div
            class="h-full rounded-full bg-gradient-to-r from-rose-400 to-white transition-all duration-200"
            :style="{ width: `${progressPct}%` }"
          />
        </div>
        <div class="flex items-center justify-between">
          <span class="text-[9.5px] text-white/60 font-mono tabular-nums">
            {{ fmtTime(music.currentTime) }} / {{ totalSec > 0 ? fmtTime(totalSec) : activeTrack?.durationText || '--:--' }}
          </span>
          <div class="flex items-center gap-2">
            <button
              v-if="activeTrack"
              type="button"
              class="size-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer"
              :class="music.isFavorite(activeTrack.videoId) ? 'text-rose-400' : 'text-white/75'"
              title="收藏曲目"
              @click="music.toggleFavorite(activeTrack)"
            >
              <Heart class="size-3.5" :class="music.isFavorite(activeTrack.videoId) ? 'fill-current' : ''" />
            </button>
            <button
              type="button"
              class="size-7 rounded-full bg-white/12 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
              title="上一曲"
              @click="music.prevTrack()"
            >
              <SkipBack class="size-3.5 fill-current" />
            </button>
            <button
              type="button"
              class="size-8 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow hover:scale-105 active:scale-95 transition-transform cursor-pointer"
              :title="music.playing ? '暂停' : '继续播放'"
              @click="music.togglePlay()"
            >
              <Loader2 v-if="music.loadingTrack" class="size-3.5 animate-spin" />
              <Pause v-else-if="music.playing" class="size-3.5 fill-current" />
              <Play v-else class="size-3.5 fill-current ml-0.5" />
            </button>
            <button
              type="button"
              class="size-7 rounded-full bg-white/12 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
              title="下一曲"
              @click="music.nextTrack()"
            >
              <SkipForward class="size-3.5 fill-current" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 右侧接下来播放 -->
    <div class="relative z-10 col-span-5 p-2.5 flex flex-col justify-between gap-1.5 bg-black/25 border-l border-white/10 min-w-0" @click.stop>
      <div class="text-[10.5px] font-semibold text-white/75 px-1">接下来播放</div>
      <div class="flex-1 flex flex-col justify-center gap-1.5 min-h-0">
        <button
          v-for="t in upcomingTracks"
          :key="t.videoId"
          type="button"
          class="w-full rounded-lg bg-white/[0.07] hover:bg-white/[0.16] px-2 py-1 flex items-center gap-2 text-left transition-colors cursor-pointer min-w-0"
          @click="music.playTrack(t)"
        >
          <div class="size-7 rounded overflow-hidden shrink-0 bg-white/10 flex items-center justify-center">
            <img
              v-if="t.thumbnail && !failedUpcomingIds[t.videoId]"
              :src="t.thumbnail"
              :alt="t.title"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover"
              @error="failedUpcomingIds = { ...failedUpcomingIds, [t.videoId]: true }"
            />
            <Music v-else class="size-3.5 text-white/60" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-[11px] font-medium text-white truncate">{{ t.title }}</div>
            <div class="text-[9.5px] text-white/65 truncate">{{ t.artist }}</div>
          </div>
        </button>
      </div>
    </div>
  </div>
</template>
