<script setup lang="ts">
import { computed } from 'vue';
import { Play, Pause, CloudRain, Waves, Wind, Flame, Radio, Sparkles } from 'lucide-vue-next';
import { useAmbienceStore, AMBIENCE_TRACKS, type AmbienceTrackId } from '@/stores/ambience';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const store = useAmbienceStore();

const TRACK_ICONS: Record<AmbienceTrackId, any> = {
  rain: CloudRain,
  waves: Waves,
  wind: Wind,
  fire: Flame,
  white: Radio,
  bowl: Sparkles,
};

const activeSummary = computed(() => {
  if (store.activeTracks.length === 0) return '点击选择自然声景';
  return store.activeTracks.map((t) => t.name.slice(0, 2)).join(' · ');
});

function openApp() {
  emit('openApp', 'ambience');
}
</script>

<template>
  <!-- 2x1 播放控制胶囊卡 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 text-white flex items-center justify-between gap-2.5 select-none cursor-pointer"
    style="background: linear-gradient(135deg, #1e293b 0%, #0f172a 55%, #1e1b4b 100%)"
    @click="openApp"
  >
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-1.5">
        <span class="text-xs font-semibold truncate">{{ config?.title || '专注白噪' }}</span>
        <span
          v-if="store.playing"
          class="inline-flex items-end gap-[2px] h-3 shrink-0"
          aria-hidden="true"
        >
          <span class="w-[2px] h-2 bg-sky-400 rounded-full animate-pulse" />
          <span class="w-[2px] h-3 bg-indigo-300 rounded-full animate-pulse [animation-delay:120ms]" />
          <span class="w-[2px] h-1.5 bg-sky-300 rounded-full animate-pulse [animation-delay:240ms]" />
        </span>
      </div>
      <div class="text-[10.5px] text-white/65 truncate mt-0.5">
        {{ store.playing ? `播放中 · ${activeSummary}` : activeSummary }}
      </div>
    </div>

    <button
      type="button"
      class="size-9 rounded-full bg-white text-slate-900 flex items-center justify-center shrink-0 hover:scale-105 active:scale-95 transition-transform cursor-pointer shadow-sm"
      :aria-label="store.playing ? '暂停白噪音' : '播放白噪音'"
      @click.stop="store.togglePlay()"
    >
      <Pause v-if="store.playing" class="size-4 fill-current" />
      <Play v-else class="size-4 fill-current ml-0.5" />
    </button>
  </div>

  <!-- 2x2 四宫格声景快控 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full p-3 text-white flex flex-col justify-between gap-2 select-none cursor-pointer"
    style="background: linear-gradient(145deg, #1e293b 0%, #0f172a 60%, #1e1b4b 100%)"
    @click="openApp"
  >
    <div class="flex items-center justify-between">
      <span class="text-xs font-semibold truncate">{{ config?.title || '专注白噪' }}</span>
      <button
        type="button"
        class="size-6 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors cursor-pointer"
        @click.stop="store.togglePlay()"
      >
        <Pause v-if="store.playing" class="size-3 fill-current" />
        <Play v-else class="size-3 fill-current ml-0.5" />
      </button>
    </div>

    <div class="grid grid-cols-2 gap-2 flex-1">
      <button
        v-for="t in AMBIENCE_TRACKS.slice(0, 4)"
        :key="t.id"
        type="button"
        class="rounded-2xl p-2 flex flex-col items-start justify-between transition-all active:scale-95 cursor-pointer border"
        :style="
          store.playing && store.volumes[t.id] > 0.01
            ? { background: t.gradient, borderColor: 'rgba(255,255,255,0.28)' }
            : undefined
        "
        :class="
          store.playing && store.volumes[t.id] > 0.01
            ? 'text-white shadow-sm'
            : 'bg-white/[0.08] hover:bg-white/[0.14] border-white/[0.08] text-white/80'
        "
        @click.stop="store.toggleTrack(t.id)"
      >
        <component :is="TRACK_ICONS[t.id]" class="size-4" />
        <span class="text-[11px] font-medium truncate w-full text-left">{{ t.name.slice(0, 4) }}</span>
      </button>
    </div>
  </div>

  <!-- 4x2 六声景完整混音卡 -->
  <div
    v-else
    class="h-full p-3.5 text-white flex flex-col justify-between gap-2.5 select-none cursor-pointer"
    style="background: linear-gradient(145deg, #1e293b 0%, #0f172a 58%, #1e1b4b 100%)"
    @click="openApp"
  >
    <div class="flex items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="text-xs font-semibold">{{ config?.title || '专注白噪' }}</div>
        <div class="text-[10.5px] text-white/60 truncate">
          {{ store.playing ? `混音播放中 · ${activeSummary}` : '点击任意声景开始混音' }}
        </div>
      </div>
      <button
        type="button"
        class="h-7 px-3 rounded-full bg-white text-slate-900 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 active:scale-95 transition-transform cursor-pointer"
        @click.stop="store.togglePlay()"
      >
        <Pause v-if="store.playing" class="size-3 fill-current" />
        <Play v-else class="size-3 fill-current" />
        <span>{{ store.playing ? '暂停' : '播放' }}</span>
      </button>
    </div>

    <div class="grid grid-cols-3 gap-2 flex-1">
      <button
        v-for="t in AMBIENCE_TRACKS"
        :key="t.id"
        type="button"
        class="rounded-2xl px-2.5 py-2 flex items-center gap-2 transition-all active:scale-95 cursor-pointer border text-left"
        :style="
          store.playing && store.volumes[t.id] > 0.01
            ? { background: t.gradient, borderColor: 'rgba(255,255,255,0.28)' }
            : undefined
        "
        :class="
          store.playing && store.volumes[t.id] > 0.01
            ? 'text-white shadow-sm'
            : 'bg-white/[0.08] hover:bg-white/[0.14] border-white/[0.08] text-white/80'
        "
        @click.stop="store.toggleTrack(t.id)"
      >
        <component :is="TRACK_ICONS[t.id]" class="size-4 shrink-0" />
        <span class="text-[11px] font-medium truncate">{{ t.name }}</span>
      </button>
    </div>
  </div>
</template>
