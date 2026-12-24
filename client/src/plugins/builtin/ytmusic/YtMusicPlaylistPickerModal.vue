<script setup lang="ts">
import { ref, watch } from 'vue';
import { Check, Plus, X } from 'lucide-vue-next';
import { useYtMusicStore, type YtTrack, type YtPlaylist } from '@/stores/ytmusic';

const props = defineProps<{
  track: YtTrack | null;
}>();

const emit = defineEmits<{
  close: [];
}>();

const music = useYtMusicStore();
const quickPlaylistName = ref('');

watch(
  () => props.track,
  () => {
    quickPlaylistName.value = '';
  }
);

function handlePickPlaylist(pl: YtPlaylist) {
  if (!props.track) return;
  music.addTrackToPlaylist(pl.id, props.track);
  emit('close');
}

function handleCreateAndAdd() {
  const name = quickPlaylistName.value.trim();
  if (!props.track || !name) return;
  music.createPlaylist(name, [props.track]);
  quickPlaylistName.value = '';
  emit('close');
}
</script>

<template>
  <!-- Compact Add-to-Local-Playlist Picker Overlay -->
  <div
    v-if="props.track"
    class="absolute inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
    @click="emit('close')"
  >
    <div
      class="w-full max-w-xs rounded-2xl bg-[#18151f]/95 ring-1 ring-white/[0.12] shadow-2xl p-4 space-y-3 text-white"
      @click.stop
    >
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0">
          <div class="text-xs font-semibold text-white">加入本地歌单</div>
          <div class="text-[11px] text-white/45 truncate mt-0.5">{{ props.track.title }}</div>
        </div>
        <button
          type="button"
          class="size-6 rounded-lg text-white/50 hover:text-white flex items-center justify-center cursor-pointer"
          @click="emit('close')"
        >
          <X class="size-3.5" />
        </button>
      </div>

      <div v-if="music.playlists.length > 0" class="max-h-48 overflow-y-auto space-y-1 pr-0.5">
        <button
          v-for="pl in music.playlists"
          :key="pl.id"
          type="button"
          class="w-full px-2.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
          @click="handlePickPlaylist(pl)"
        >
          <div class="min-w-0">
            <div class="text-xs font-medium text-white/90 truncate">{{ pl.title }}</div>
            <div class="text-[10.5px] text-white/40">{{ pl.tracks.length }} 首</div>
          </div>
          <Check
            v-if="pl.tracks.some((t) => t.videoId === props.track?.videoId)"
            class="size-3.5 text-[#ff6478] shrink-0"
          />
          <Plus v-else class="size-3.5 text-white/45 shrink-0" />
        </button>
      </div>
      <div v-else class="py-3 text-center text-[11px] text-white/45">
        暂无本地歌单，在下方输入名称直接新建
      </div>

      <form class="flex items-center gap-1.5 pt-1 border-t border-white/[0.07]" @submit.prevent="handleCreateAndAdd">
        <input
          v-model="quickPlaylistName"
          type="text"
          maxlength="60"
          placeholder="新建歌单并加入..."
          class="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-black/35 ring-1 ring-white/10 focus:ring-[#fa2d48]/55 text-xs text-white placeholder:text-white/35 outline-none"
        />
        <button
          type="submit"
          :disabled="!quickPlaylistName.trim()"
          class="h-8 px-3 rounded-lg bg-[#fa2d48] hover:bg-[#ff3b56] disabled:opacity-45 text-xs text-white font-medium shrink-0 cursor-pointer transition-colors"
        >
          新建
        </button>
      </form>
    </div>
  </div>
</template>
