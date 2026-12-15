<script setup lang="ts">
import { ref, computed } from 'vue';
import {
  Search,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  ListMusic,
  Link2,
  Loader2,
  Trash2,
  Volume2,
  Repeat,
  Repeat1,
  Shuffle,
  Music,
  Sparkles,
  Server,
  X,
} from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';
import { useYtMusicStore, type YtTrack } from '@/stores/ytmusic';

const music = useYtMusicStore();

const activeView = ref<'discover' | 'favorites' | 'playlist'>('discover');
const selectedPlaylistId = ref<string>('');
const searchQuery = ref('');
const searching = ref(false);
const searchResults = ref<YtTrack[]>([]);
const hasSearched = ref(false);

const showImportBar = ref(false);
const showNodeBar = ref(false);
const playlistUrlInput = ref('');
const pipedApiInput = ref(music.pipedApi || '');
const importing = ref(false);

function handleSavePipedNode() {
  const raw = pipedApiInput.value.trim();
  if (raw && !/^https:\/\//i.test(raw)) {
    toast.error('自定义音频节点必须以 https:// 开头');
    return;
  }
  music.setPipedApi(raw);
  showNodeBar.value = false;
  toast.success(raw ? '已保存自定义 Piped 音频节点' : '已恢复默认多节点竞速解析');
}

function handleResetPipedNode() {
  pipedApiInput.value = '';
  music.setPipedApi('');
  showNodeBar.value = false;
  toast.success('已恢复默认多节点竞速解析');
}

const HOT_QUERIES = ['周杰伦', '陈奕迅', 'Lofi Hip Hop', '久石让', 'City Pop', '林俊杰'];

const activePlaylist = computed(
  () => music.playlists.find((p) => p.id === selectedPlaylistId.value) || null
);

const displayedTracks = computed<YtTrack[]>(() => {
  if (activeView.value === 'favorites') return music.favorites;
  if (activeView.value === 'playlist') return activePlaylist.value?.tracks || [];
  return hasSearched.value ? searchResults.value : music.curatedTracks;
});

const progressModel = computed({
  get: () => [Math.floor(music.currentTime)],
  set: (v: number[]) => music.seek(v[0] ?? 0),
});

const volumeModel = computed({
  get: () => [Math.round(music.volume * 100)],
  set: (v: number[]) => music.setVolume((v[0] ?? 80) / 100),
});

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

async function handleSearch(q?: string) {
  const keyword = (q ?? searchQuery.value).trim();
  if (!keyword || searching.value) return;
  searchQuery.value = keyword;
  activeView.value = 'discover';
  searching.value = true;
  try {
    searchResults.value = await music.searchTracks(keyword);
    hasSearched.value = true;
    if (searchResults.value.length === 0) {
      toast.info('未找到匹配曲目，请尝试更换关键词');
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '搜索失败，请稍后重试');
  } finally {
    searching.value = false;
  }
}

async function handleImportPlaylist() {
  const url = playlistUrlInput.value.trim();
  if (!url || importing.value) return;
  importing.value = true;
  try {
    const pl = await music.importPlaylistByUrl(url);
    playlistUrlInput.value = '';
    showImportBar.value = false;
    selectedPlaylistId.value = pl.id;
    activeView.value = 'playlist';
  } catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '导入歌单失败');
  } finally {
    importing.value = false;
  }
}

function handleToggleFav(track: YtTrack) {
  const added = music.toggleFavorite(track);
  toast.success(added ? `已收藏「${track.title}」` : `已取消收藏「${track.title}」`);
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden">
    <div class="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
      <!-- Left Sidebar -->
      <aside
        class="w-full md:w-56 border-b md:border-b-0 md:border-r flex flex-col shrink-0 overflow-hidden"
        :style="{
          backgroundColor: 'var(--zen-window-header)',
          borderColor: 'var(--zen-glass-border)',
        }"
      >
        <div class="p-3 flex items-center gap-2 shrink-0">
          <div class="relative flex-1 min-w-0">
            <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              v-model="searchQuery"
              type="text"
              placeholder="搜索歌曲、歌手..."
              class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.07] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.11] transition-all"
              @keyup.enter="handleSearch()"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground cursor-pointer"
              @click="searchQuery = ''; hasSearched = false"
            >
              <X class="size-2.5" />
            </button>
          </div>
          <button
            type="button"
            class="size-8 rounded-full bg-rose-500 text-white hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 cursor-pointer shadow-xs transition-all"
            title="导入 YouTube 歌单 URL"
            @click="showImportBar = !showImportBar; showNodeBar = false"
          >
            <Link2 class="size-3.5" />
          </button>
          <button
            type="button"
            class="relative size-8 rounded-full border border-border/70 bg-card text-foreground/80 hover:text-foreground hover:bg-foreground/[0.08] flex items-center justify-center shrink-0 cursor-pointer transition-all"
            title="自定义音频解析节点 (Piped API)"
            @click="showNodeBar = !showNodeBar; showImportBar = false; pipedApiInput = music.pipedApi || ''"
          >
            <Server class="size-3.5" />
            <span v-if="music.pipedApi" class="absolute top-1 right-1 size-1.5 rounded-full bg-emerald-500" />
          </button>
        </div>

        <nav class="flex md:flex-col gap-1 px-2 pb-2 md:flex-1 overflow-x-auto md:overflow-y-auto scrollbar-none">
          <button
            type="button"
            class="shrink-0 md:w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
            :class="activeView === 'discover' ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
            @click="activeView = 'discover'"
          >
            <Sparkles class="size-3.5 shrink-0" />
            <span>发现与搜索</span>
          </button>

          <button
            type="button"
            class="shrink-0 md:w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
            :class="activeView === 'favorites' ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
            @click="activeView = 'favorites'"
          >
            <span class="flex items-center gap-2">
              <Heart class="size-3.5 shrink-0" />
              <span>我的收藏</span>
            </span>
            <span class="text-[10px] font-mono opacity-75">{{ music.favorites.length }}</span>
          </button>

          <div
            v-if="music.playlists.length > 0"
            class="hidden md:block pt-2 mt-1 border-t space-y-0.5"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              已导入歌单
            </div>
            <div
              v-for="pl in music.playlists"
              :key="pl.id"
              class="group flex items-center justify-between gap-1 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer"
              :class="activeView === 'playlist' && selectedPlaylistId === pl.id ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
              @click="selectedPlaylistId = pl.id; activeView = 'playlist'"
            >
              <span class="flex items-center gap-2 min-w-0">
                <ListMusic class="size-3.5 shrink-0 opacity-80" />
                <span class="truncate">{{ pl.title }}</span>
              </span>
              <button
                type="button"
                class="opacity-0 group-hover:opacity-100 size-5 rounded-full hover:bg-black/15 flex items-center justify-center shrink-0 cursor-pointer"
                title="删除歌单"
                @click.stop="music.removePlaylist(pl.id)"
              >
                <Trash2 class="size-3" />
              </button>
            </div>
          </div>
        </nav>
      </aside>

      <!-- Main Workspace -->
      <section class="flex-1 min-w-0 flex flex-col overflow-hidden">
        <!-- Collapsible URL Playlist Importer -->
        <div
          v-if="showImportBar"
          class="px-4 sm:px-6 py-3 border-b flex flex-wrap items-center gap-2 shrink-0"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <Input
            v-model="playlistUrlInput"
            placeholder="粘贴 YouTube / YouTube Music 歌单或单曲链接 (https://music.youtube.com/playlist?list=...)"
            class="flex-1 min-w-[220px] h-8 text-xs"
            @keyup.enter="handleImportPlaylist"
          />
          <Button size="sm" class="h-8 px-3 text-xs cursor-pointer" :disabled="importing || !playlistUrlInput.trim()" @click="handleImportPlaylist">
            <Loader2 v-if="importing" class="size-3.5 mr-1 animate-spin" />
            <span>{{ importing ? '解析中...' : '导入歌单' }}</span>
          </Button>
        </div>

        <!-- Collapsible Custom Audio Node Settings -->
        <div
          v-if="showNodeBar"
          class="px-4 sm:px-6 py-3 border-b flex flex-wrap items-center gap-2 shrink-0"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <Input
            v-model="pipedApiInput"
            placeholder="自定义 Piped API 节点（留空则使用内置多节点竞速，如 https://api.piped.private.coffee）"
            class="flex-1 min-w-[220px] h-8 text-xs font-mono"
            @keyup.enter="handleSavePipedNode"
          />
          <Button size="sm" class="h-8 px-3 text-xs cursor-pointer" @click="handleSavePipedNode">
            保存节点
          </Button>
          <Button
            v-if="music.pipedApi || pipedApiInput"
            size="sm"
            variant="outline"
            class="h-8 px-2.5 text-xs cursor-pointer"
            @click="handleResetPipedNode"
          >
            恢复默认
          </Button>
        </div>

        <!-- Track List Body -->
        <div class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 class="text-sm font-semibold text-foreground m-0">
                <template v-if="activeView === 'favorites'">我的收藏 ({{ music.favorites.length }})</template>
                <template v-else-if="activeView === 'playlist'">{{ activePlaylist?.title || '歌单' }} ({{ displayedTracks.length }})</template>
                <template v-else-if="hasSearched">搜索「{{ searchQuery }}」({{ searchResults.length }})</template>
                <template v-else>精选电台与推荐</template>
              </h3>
              <p class="text-xs text-muted-foreground m-0 mt-0.5">
                纯净无广告音频流播放，关闭窗口后可在灵动岛与控制中心继续控制
              </p>
            </div>

            <Button
              v-if="displayedTracks.length > 0"
              size="sm"
              class="h-7 px-3 text-xs gap-1.5 rounded-full cursor-pointer"
              @click="music.playTrack(displayedTracks[0], displayedTracks)"
            >
              <Play class="size-3 fill-current" />
              <span>播放全部</span>
            </Button>
          </div>

          <!-- Hot Search Pills -->
          <div v-if="activeView === 'discover'" class="flex items-center gap-1.5 flex-wrap">
            <button
              v-for="tag in HOT_QUERIES"
              :key="tag"
              type="button"
              class="px-2.5 py-1 rounded-full text-[11px] border border-border/70 bg-card hover:bg-primary hover:text-primary-foreground hover:border-primary transition-colors cursor-pointer"
              @click="handleSearch(tag)"
            >
              {{ tag }}
            </button>
          </div>

          <div v-if="searching" class="py-16 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 class="size-6 animate-spin text-primary" />
            <span>正在检索 YouTube Music 曲库...</span>
          </div>

          <div v-else-if="displayedTracks.length === 0" class="py-16 text-center text-xs text-muted-foreground space-y-2">
            <Music class="size-8 mx-auto opacity-30" />
            <div>{{ activeView === 'favorites' ? '还没有收藏歌曲，点击任意曲目红心即可收藏' : '暂无曲目，请搜索歌曲或导入歌单链接' }}</div>
          </div>

          <div v-else class="space-y-1.5">
            <div
              v-for="track in displayedTracks"
              :key="track.videoId"
              class="group flex items-center gap-3 p-2.5 rounded-2xl border transition-all cursor-pointer"
              :class="
                music.currentTrack?.videoId === track.videoId
                  ? 'border-primary/60 bg-primary/[0.09]'
                  : 'border-transparent hover:border-border/70 hover:bg-card'
              "
              @click="music.playTrack(track, displayedTracks)"
            >
              <div class="relative size-11 rounded-xl overflow-hidden bg-muted shrink-0">
                <img :src="track.thumbnail" :alt="track.title" class="w-full h-full object-cover" loading="lazy" />
                <div
                  class="absolute inset-0 bg-black/40 flex items-center justify-center transition-opacity"
                  :class="music.currentTrack?.videoId === track.videoId ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                >
                  <Loader2 v-if="music.currentTrack?.videoId === track.videoId && music.loadingTrack" class="size-4 text-white animate-spin" />
                  <Pause v-else-if="music.currentTrack?.videoId === track.videoId && music.playing" class="size-4 text-white fill-current" />
                  <Play v-else class="size-4 text-white fill-current ml-0.5" />
                </div>
              </div>

              <div class="min-w-0 flex-1">
                <div
                  class="text-xs font-semibold truncate"
                  :class="music.currentTrack?.videoId === track.videoId ? 'text-primary' : 'text-foreground'"
                >
                  {{ track.title }}
                </div>
                <div class="text-[11px] text-muted-foreground truncate mt-0.5">{{ track.artist }}</div>
              </div>

              <span v-if="track.durationText" class="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                {{ track.durationText }}
              </span>

              <button
                type="button"
                class="size-7 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                :class="music.isFavorite(track.videoId) ? 'text-rose-500' : 'text-muted-foreground hover:text-foreground'"
                :title="music.isFavorite(track.videoId) ? '取消收藏' : '收藏'"
                @click.stop="handleToggleFav(track)"
              >
                <Heart class="size-3.5" :class="music.isFavorite(track.videoId) ? 'fill-current' : ''" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- Persistent Bottom iOS Player Dock -->
    <footer
      class="px-4 py-2.5 border-t flex flex-col sm:flex-row items-center gap-3 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <!-- Track Info -->
      <div class="flex items-center gap-2.5 w-full sm:w-56 min-w-0 shrink-0">
        <div class="size-10 rounded-xl overflow-hidden bg-muted shrink-0 flex items-center justify-center">
          <img
            v-if="music.currentTrack"
            :src="music.currentTrack.thumbnail"
            :alt="music.currentTrack.title"
            class="w-full h-full object-cover"
          />
          <Music v-else class="size-4 text-muted-foreground" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="text-xs font-semibold text-foreground truncate">
            {{ music.currentTrack?.title || '未在播放' }}
          </div>
          <div class="text-[11px] text-muted-foreground truncate">
            {{ music.errorMsg || music.currentTrack?.artist || '点击任意歌曲开始播放' }}
          </div>
        </div>
      </div>

      <!-- Center Controls & Scrubber -->
      <div class="flex-1 w-full flex flex-col items-center gap-1 min-w-0">
        <div class="flex items-center gap-3">
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
            title="切换循环模式"
            @click="music.cycleRepeatMode()"
          >
            <Repeat1 v-if="music.repeatMode === 'one'" class="size-3.5 text-primary" />
            <Shuffle v-else-if="music.repeatMode === 'shuffle'" class="size-3.5 text-primary" />
            <Repeat v-else class="size-3.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-foreground cursor-pointer"
            title="上一曲"
            @click="music.prevTrack()"
          >
            <SkipBack class="size-4 fill-current" />
          </button>
          <button
            type="button"
            class="size-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-sm hover:opacity-90 active:scale-95 transition-all cursor-pointer"
            :title="music.playing ? '暂停' : '播放'"
            @click="music.togglePlay()"
          >
            <Loader2 v-if="music.loadingTrack" class="size-4 animate-spin" />
            <Pause v-else-if="music.playing" class="size-4 fill-current" />
            <Play v-else class="size-4 fill-current ml-0.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-foreground cursor-pointer"
            title="下一曲"
            @click="music.nextTrack()"
          >
            <SkipForward class="size-4 fill-current" />
          </button>
        </div>

        <div class="w-full max-w-md flex items-center gap-2 text-[10px] font-mono tabular-nums text-muted-foreground">
          <span>{{ formatTime(music.currentTime) }}</span>
          <Slider
            v-model="progressModel"
            :min="0"
            :max="Math.max(1, Math.floor(music.duration))"
            :step="1"
            class="flex-1"
          />
          <span>{{ formatTime(music.duration) }}</span>
        </div>
      </div>

      <!-- Volume -->
      <div class="hidden sm:flex items-center gap-2 w-28 shrink-0">
        <Volume2 class="size-3.5 text-muted-foreground shrink-0" />
        <Slider v-model="volumeModel" :min="0" :max="100" :step="1" class="flex-1" />
      </div>
    </footer>
  </div>
</template>
