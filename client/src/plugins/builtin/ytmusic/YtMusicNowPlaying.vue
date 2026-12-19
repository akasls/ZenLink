<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import {
  ChevronDown,
  Music,
  Heart,
  Loader2,
  RefreshCw,
  Search,
  Languages,
  X,
} from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import { useYtMusicStore, type YtLyricsData } from '@/stores/ytmusic';

const emit = defineEmits<{
  close: [];
}>();

const music = useYtMusicStore();

const coverFailed = ref(false);
const loadingLyrics = ref(false);
const lyrics = ref<YtLyricsData>({ synced: false, lines: [], plain: '', source: '' });
const showTranslation = ref(true);
const showManualSearch = ref(false);
const manualQuery = ref('');
const mobileMode = ref<'lyrics' | 'cover'>('lyrics');

const lyricsContainerRef = ref<HTMLDivElement | null>(null);
const lineRefs = ref<Array<HTMLElement | null>>([]);
let userScrollingUntil = 0;

const hasTranslation = computed(() => lyrics.value.lines.some((l) => Boolean(l.trans)));

const activeLineIndex = computed(() => {
  const lines = lyrics.value.lines;
  if (!lyrics.value.synced || lines.length === 0) return -1;
  const t = music.currentTime + 0.15;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= t) idx = i;
    else break;
  }
  return idx;
});

async function loadTrackLyrics(force = false, customTitle?: string, customArtist?: string) {
  const track = music.currentTrack;
  const title = (customTitle ?? track?.title ?? '').trim();
  const artist = (customArtist ?? track?.artist ?? '').trim();
  if (!title) {
    lyrics.value = { synced: false, lines: [], plain: '', source: '' };
    return;
  }
  loadingLyrics.value = true;
  try {
    const res = await music.fetchLyrics(title, artist, force);
    if (!customTitle && music.currentTrack?.title !== track?.title) return;
    lyrics.value = res;
    lineRefs.value = [];
  } finally {
    loadingLyrics.value = false;
  }
}

function submitManualLyricsSearch() {
  const q = manualQuery.value.trim();
  if (!q) return;
  showManualSearch.value = false;
  void loadTrackLyrics(true, q, '');
}

function handleSeekToLine(sec: number) {
  music.seek(sec);
  if (!music.playing) {
    music.play();
  }
}

function onLyricsUserScroll() {
  userScrollingUntil = Date.now() + 4500;
}

function handleToggleFav() {
  const cur = music.currentTrack;
  if (!cur) return;
  const added = music.toggleFavorite(cur);
  toast.success(added ? `已收藏「${cur.title}」` : `已取消收藏「${cur.title}」`);
}

function setLineRef(el: unknown, idx: number) {
  lineRefs.value[idx] = el instanceof HTMLElement ? el : null;
}

watch(
  () => `${music.currentTrack?.videoId || ''}::${music.currentTrack?.title || ''}`,
  () => {
    coverFailed.value = false;
    showManualSearch.value = false;
    manualQuery.value = music.currentTrack?.title || '';
    void loadTrackLyrics(false);
  },
  { immediate: true }
);

watch(activeLineIndex, (idx) => {
  if (idx < 0 || Date.now() < userScrollingUntil) return;
  nextTick(() => {
    const el = lineRefs.value[idx];
    const container = lyricsContainerRef.value;
    if (el && container) {
      const targetTop = el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
    }
  });
});

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation();
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="relative flex-1 min-h-0 flex flex-col overflow-hidden">
    <!-- Subtle Static Album-Art Ambient Wash -->
    <img
      v-if="music.currentTrack?.thumbnail && !coverFailed"
      :src="music.currentTrack.thumbnail"
      alt=""
      referrerpolicy="no-referrer"
      class="absolute inset-0 w-full h-full object-cover opacity-22 blur-3xl scale-125 pointer-events-none select-none"
      @error="coverFailed = true"
    />
    <div
      class="absolute inset-0 pointer-events-none"
      style="background: radial-gradient(circle at 24% 45%, rgba(250, 45, 72, 0.12) 0%, transparent 55%), linear-gradient(180deg, rgba(16, 13, 20, 0.72) 0%, rgba(12, 10, 15, 0.92) 100%)"
    />

    <!-- Top Action Bar -->
    <div class="relative z-10 px-4 sm:px-6 pt-3.5 pb-2 flex items-center justify-between gap-2 shrink-0 pr-28 sm:pr-32">
      <button
        type="button"
        class="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/85 hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
        @click="emit('close')"
      >
        <ChevronDown class="size-3.5" />
        <span>收起</span>
      </button>

      <!-- Mobile Cover/Lyrics Toggle -->
      <div class="flex lg:hidden items-center gap-1 p-0.5 rounded-lg bg-white/[0.07]">
        <button
          type="button"
          class="h-6 px-2.5 rounded-md text-[11px] transition-colors cursor-pointer"
          :class="mobileMode === 'cover' ? 'bg-white/15 text-white font-medium' : 'text-white/55'"
          @click="mobileMode = 'cover'"
        >
          封面
        </button>
        <button
          type="button"
          class="h-6 px-2.5 rounded-md text-[11px] transition-colors cursor-pointer"
          :class="mobileMode === 'lyrics' ? 'bg-white/15 text-white font-medium' : 'text-white/55'"
          @click="mobileMode = 'lyrics'"
        >
          歌词
        </button>
      </div>

      <div class="flex items-center gap-1.5">
        <button
          v-if="hasTranslation"
          type="button"
          class="h-7 px-2 rounded-lg text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
          :class="showTranslation ? 'bg-white/15 text-white' : 'bg-white/[0.06] text-white/55 hover:text-white'"
          title="切换双语译文"
          @click="showTranslation = !showTranslation"
        >
          <Languages class="size-3" />
          <span class="hidden sm:inline">译</span>
        </button>
        <button
          type="button"
          class="size-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-white/70 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
          title="手动搜索歌词"
          aria-label="手动搜索歌词"
          @click="showManualSearch = !showManualSearch"
        >
          <Search class="size-3.5" />
        </button>
        <button
          type="button"
          class="size-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-white/70 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
          title="重新匹配歌词"
          aria-label="重新匹配歌词"
          :disabled="loadingLyrics"
          @click="loadTrackLyrics(true)"
        >
          <RefreshCw class="size-3.5" :class="{ 'animate-spin': loadingLyrics }" />
        </button>
      </div>
    </div>

    <!-- Optional Manual Lyric Search Bar -->
    <form
      v-if="showManualSearch"
      class="relative z-10 px-4 sm:px-6 pb-2 flex items-center gap-2 max-w-md ml-auto mr-4 sm:mr-6 w-full"
      @submit.prevent="submitManualLyricsSearch"
    >
      <input
        v-model="manualQuery"
        type="text"
        placeholder="输入纯净歌名/歌手重新匹配歌词..."
        class="flex-1 h-8 px-3 rounded-xl bg-black/35 ring-1 ring-white/15 focus:ring-[#fa2d48]/60 text-xs text-white placeholder:text-white/35 outline-none"
      />
      <button
        type="submit"
        class="h-8 px-3 rounded-xl bg-[#fa2d48] hover:bg-[#ff3b56] text-xs text-white font-medium cursor-pointer transition-colors"
      >
        匹配
      </button>
      <button
        type="button"
        class="size-8 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-white/70 flex items-center justify-center cursor-pointer"
        @click="showManualSearch = false"
      >
        <X class="size-3.5" />
      </button>
    </form>

    <!-- Main 2-Column Playing Stage -->
    <div class="relative z-10 flex-1 min-h-0 px-5 sm:px-10 py-3 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center overflow-hidden">
      <!-- Left: Album Art & Track Meta -->
      <div
        class="lg:col-span-5 flex-col items-center lg:items-start justify-center gap-5 min-w-0"
        :class="mobileMode === 'cover' ? 'flex' : 'hidden lg:flex'"
      >
        <div class="size-56 sm:size-64 xl:size-72 rounded-2xl overflow-hidden bg-white/[0.06] ring-1 ring-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.6)] flex items-center justify-center shrink-0">
          <img
            v-if="music.currentTrack?.thumbnail && !coverFailed"
            :src="music.currentTrack.thumbnail"
            :alt="music.currentTrack.title"
            referrerpolicy="no-referrer"
            class="w-full h-full object-cover"
            @error="coverFailed = true"
          />
          <Music v-else class="size-16 text-white/25" />
        </div>

        <div class="w-full max-w-xs sm:max-w-sm flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1 text-center lg:text-left">
            <h2 class="text-lg sm:text-xl font-bold text-white truncate m-0 leading-snug">
              {{ music.currentTrack?.title || '未在播放' }}
            </h2>
            <p class="text-xs sm:text-sm text-white/55 truncate m-0 mt-1">
              {{ music.currentTrack?.artist || '选择曲目开始播放' }}
            </p>
            <div v-if="lyrics.source" class="text-[10.5px] text-white/30 mt-2">
              歌词来源：{{ lyrics.source }}
            </div>
          </div>

          <button
            v-if="music.currentTrack"
            type="button"
            class="size-9 rounded-full bg-white/[0.07] hover:bg-white/[0.14] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            :class="music.isFavorite(music.currentTrack.videoId) ? 'text-[#fa2d48]' : 'text-white/55 hover:text-white'"
            :title="music.isFavorite(music.currentTrack.videoId) ? '取消收藏' : '收藏'"
            @click="handleToggleFav"
          >
            <Heart class="size-4" :class="music.isFavorite(music.currentTrack.videoId) ? 'fill-current' : ''" />
          </button>
        </div>
      </div>

      <!-- Right: Synced Scrolling Lyrics -->
      <div
        class="lg:col-span-7 h-full min-h-0 flex-col overflow-hidden"
        :class="mobileMode === 'lyrics' ? 'flex' : 'hidden lg:flex'"
      >
        <!-- Mobile Mini Track Header above Lyrics -->
        <div class="flex lg:hidden items-center gap-3 pb-3 mb-2 border-b border-white/[0.06] shrink-0">
          <div class="size-10 rounded-xl overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
            <img
              v-if="music.currentTrack?.thumbnail && !coverFailed"
              :src="music.currentTrack.thumbnail"
              :alt="music.currentTrack.title"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover"
              @error="coverFailed = true"
            />
            <Music v-else class="size-4 text-white/35" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-xs font-semibold text-white truncate">{{ music.currentTrack?.title }}</div>
            <div class="text-[11px] text-white/50 truncate">{{ music.currentTrack?.artist }}</div>
          </div>
        </div>

        <div v-if="loadingLyrics" class="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-white/50">
          <Loader2 class="size-6 animate-spin text-[#fa2d48]" />
          <span>正在匹配歌词...</span>
        </div>

        <!-- Synced LRC Lines (Click any line to seek) -->
        <div
          v-else-if="lyrics.synced && lyrics.lines.length > 0"
          ref="lyricsContainerRef"
          class="relative flex-1 min-h-0 overflow-y-auto scrollbar-none py-24 space-y-4 sm:space-y-5 pr-2 [mask-image:linear-gradient(180deg,transparent_0%,black_12%,black_88%,transparent_100%)]"
          @wheel.passive="onLyricsUserScroll"
          @touchstart.passive="onLyricsUserScroll"
        >
          <button
            v-for="(line, idx) in lyrics.lines"
            :key="`${line.time}-${idx}`"
            :ref="(el) => setLineRef(el, idx)"
            type="button"
            class="block w-full text-left transition-all duration-300 cursor-pointer origin-left"
            :class="
              idx === activeLineIndex
                ? 'text-white text-lg sm:text-[21px] font-semibold leading-snug'
                : 'text-white/32 hover:text-white/75 text-sm sm:text-base font-medium leading-relaxed'
            "
            @click="handleSeekToLine(line.time)"
          >
            <div>{{ line.text }}</div>
            <div
              v-if="showTranslation && line.trans"
              class="mt-1 transition-colors"
              :class="idx === activeLineIndex ? 'text-white/65 text-xs sm:text-sm font-normal' : 'text-white/25 text-xs font-normal'"
            >
              {{ line.trans }}
            </div>
          </button>
        </div>

        <!-- Plain Unsynced Lyrics Fallback -->
        <div
          v-else-if="lyrics.plain"
          class="flex-1 min-h-0 overflow-y-auto scrollbar-none py-10 text-sm sm:text-base text-white/75 whitespace-pre-line leading-loose pr-2"
        >
          {{ lyrics.plain }}
        </div>

        <!-- No Lyrics Found -->
        <div v-else class="flex-1 flex flex-col items-center justify-center gap-3 text-center">
          <Music class="size-8 text-white/20" />
          <div class="text-xs text-white/50">纯音乐或暂未匹配到歌词</div>
          <button
            type="button"
            class="h-7 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/80 cursor-pointer transition-colors"
            @click="showManualSearch = true"
          >
            手动搜索歌词
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
