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

const lyricsContainerRef = ref<HTMLDivElement | null>(null);
const lineRefs = ref<Array<HTMLElement | null>>([]);
let userScrollingUntil = 0;

const isLetterboxedCover = computed(() => {
  const thumb = music.currentTrack?.thumbnail || '';
  return /hqdefault\.jpg/i.test(thumb);
});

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

let lyricsReqSeq = 0;

async function loadTrackLyrics(force = false, customTitle?: string, customArtist?: string) {
  const track = music.currentTrack;
  const title = (customTitle ?? track?.title ?? '').trim();
  const artist = (customArtist ?? track?.artist ?? '').trim();
  const seq = ++lyricsReqSeq;
  if (!title) {
    lyrics.value = { synced: false, lines: [], plain: '', source: '' };
    loadingLyrics.value = false;
    return;
  }
  loadingLyrics.value = true;
  try {
    const res = await music.fetchLyrics(title, artist, force);
    if (seq !== lyricsReqSeq) return;
    if (!customTitle && music.currentTrack?.videoId !== track?.videoId) return;
    lyrics.value = res;
    lineRefs.value = [];
  } finally {
    if (seq === lyricsReqSeq) {
      loadingLyrics.value = false;
    }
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

const rootEl = ref<HTMLElement | null>(null);

function onKeydown(e: KeyboardEvent) {
  if (!rootEl.value || rootEl.value.offsetParent === null) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true);
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown, true);
});
</script>

<template>
  <div ref="rootEl" class="relative flex-1 min-h-0 flex flex-col overflow-hidden">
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

    <!-- Unified Single-Page Playing Stage (Cover + Synced Lyrics Always Together) -->
    <div class="relative z-10 flex-1 min-h-0 px-4 sm:px-8 md:px-10 py-2 sm:py-3 flex flex-col md:grid md:grid-cols-12 gap-4 md:gap-8 lg:gap-10 md:items-center overflow-hidden">
      <!-- Cover & Track Meta (Top compact row on phones, Left showcase column on tablet/desktop) -->
      <div class="md:col-span-5 flex flex-row md:flex-col items-center md:items-start justify-start md:justify-center gap-3.5 md:gap-5 min-w-0 shrink-0 pb-3 md:pb-0 border-b border-white/[0.06] md:border-b-0">
        <div class="size-16 sm:size-20 md:size-52 lg:size-64 xl:size-72 2xl:size-80 rounded-xl md:rounded-2xl overflow-hidden bg-white/[0.06] ring-1 ring-white/15 shadow-[0_14px_34px_rgba(0,0,0,0.45)] md:shadow-[0_24px_60px_rgba(0,0,0,0.6)] flex items-center justify-center shrink-0">
          <img
            v-if="music.currentTrack?.thumbnail && !coverFailed"
            :src="music.currentTrack.thumbnail"
            :alt="music.currentTrack.title"
            referrerpolicy="no-referrer"
            class="w-full h-full object-cover transition-transform duration-500"
            :class="isLetterboxedCover ? 'scale-[1.36]' : ''"
            @error="coverFailed = true"
          />
          <Music v-else class="size-7 md:size-16 text-white/25" />
        </div>

        <div class="w-full md:w-52 lg:w-64 xl:w-72 2xl:w-80 flex items-center md:items-start justify-between gap-3 min-w-0 flex-1 md:flex-initial">
          <div class="min-w-0 flex-1 text-left">
            <h2 class="text-sm sm:text-base md:text-lg lg:text-xl font-bold text-white truncate m-0 leading-snug">
              {{ music.currentTrack?.title || '未在播放' }}
            </h2>
            <p class="text-xs sm:text-sm text-white/55 truncate m-0 mt-0.5 md:mt-1">
              {{ music.currentTrack?.artist || '选择曲目开始播放' }}
            </p>
            <div v-if="lyrics.source" class="hidden md:block text-[10.5px] text-white/30 mt-2">
              歌词来源：{{ lyrics.source }}
            </div>
          </div>

          <button
            v-if="music.currentTrack"
            type="button"
            class="size-8 md:size-9 rounded-full flex items-center justify-center shrink-0 transition-all active:scale-90 cursor-pointer"
            :class="music.isFavorite(music.currentTrack.videoId) ? 'text-[#fa2d48]' : 'text-white/50 hover:text-white'"
            :title="music.isFavorite(music.currentTrack.videoId) ? '取消收藏' : '收藏'"
            @click="handleToggleFav"
          >
            <Heart class="size-4" :class="music.isFavorite(music.currentTrack.videoId) ? 'fill-current' : ''" />
          </button>
        </div>
      </div>

      <!-- Synced Scrolling Lyrics (Always visible on the same screen) -->
      <div class="md:col-span-7 flex-1 md:h-full min-h-0 flex flex-col overflow-hidden">

        <div v-if="loadingLyrics" class="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-white/50">
          <Loader2 class="size-6 animate-spin text-[#fa2d48]" />
          <span>正在匹配歌词...</span>
        </div>

        <!-- Synced LRC Lines (Click any line to seek) -->
        <div
          v-else-if="lyrics.synced && lyrics.lines.length > 0"
          ref="lyricsContainerRef"
          class="relative flex-1 min-h-0 overflow-y-auto scrollbar-none py-10 md:py-24 space-y-4 sm:space-y-5 pr-2 [mask-image:linear-gradient(180deg,transparent_0%,black_12%,black_88%,transparent_100%)]"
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
