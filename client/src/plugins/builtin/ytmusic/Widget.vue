<script setup lang="ts">
import { Music, Play, Pause, SkipForward, Loader2 } from 'lucide-vue-next';
import { useYtMusicStore } from '@/stores/ytmusic';
import type { WidgetSize } from '@/plugins/types';

defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
}>();

const emit = defineEmits<{ openApp: [viewId: string] }>();
const music = useYtMusicStore();
</script>

<template>
  <div
    class="h-full w-full flex flex-col justify-between p-3.5 select-none cursor-pointer relative overflow-hidden text-white"
    style="background: linear-gradient(145deg, #2b1320 0%, #191421 55%, #121216 100%)"
    @click="emit('openApp', 'ytmusic')"
  >
    <img
      v-if="music.currentTrack"
      :src="music.currentTrack.thumbnail"
      alt=""
      class="absolute inset-0 w-full h-full object-cover opacity-25 blur-xl scale-110 pointer-events-none"
    />

    <div class="relative z-10 flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="size-6 rounded-lg bg-rose-500 flex items-center justify-center shrink-0 shadow-sm">
          <Music class="size-3.5 text-white" />
        </span>
        <span class="text-xs font-semibold truncate text-white/95">
          {{ config?.title || 'YouTube Music' }}
        </span>
      </div>
      <span
        v-if="music.playing"
        class="px-1.5 py-0.5 rounded-full bg-rose-500/30 text-[10px] font-medium text-rose-200 shrink-0"
      >
        播放中
      </span>
    </div>

    <div class="relative z-10 flex items-center gap-3 min-w-0 mt-auto">
      <div class="size-11 rounded-xl overflow-hidden bg-white/10 shrink-0 flex items-center justify-center shadow">
        <img
          v-if="music.currentTrack"
          :src="music.currentTrack.thumbnail"
          :alt="music.currentTrack.title"
          class="w-full h-full object-cover"
        />
        <Music v-else class="size-5 text-white/60" />
      </div>
      <div class="min-w-0 flex-1">
        <div class="text-xs font-semibold text-white truncate">
          {{ music.currentTrack?.title || '点击搜索或导入歌单' }}
        </div>
        <div class="text-[11px] text-white/70 truncate mt-0.5">
          {{ music.currentTrack?.artist || '无广告在线音乐' }}
        </div>
      </div>
      <div class="flex items-center gap-1 shrink-0" @click.stop>
        <button
          type="button"
          class="size-8 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          :title="music.playing ? '暂停' : '播放'"
          @click="music.togglePlay()"
        >
          <Loader2 v-if="music.loadingTrack" class="size-3.5 animate-spin" />
          <Pause v-else-if="music.playing" class="size-3.5 fill-current" />
          <Play v-else class="size-3.5 fill-current ml-0.5" />
        </button>
        <button
          v-if="size === '4x2' || size === '2x1'"
          type="button"
          class="size-7 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
          title="下一曲"
          @click="music.nextTrack()"
        >
          <SkipForward class="size-3.5 fill-current" />
        </button>
      </div>
    </div>
  </div>
</template>
