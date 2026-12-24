<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { Clapperboard, Star, Play, RefreshCw, Lock } from 'lucide-vue-next';
import api from '@/api/client';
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
const canAccess = computed(() => authStore.isLoggedIn || siteStore.cinemaPublicEnabled);

interface MovieItem {
  id: string;
  title: string;
  rate: string;
  cover: string;
}

const FALLBACK_MOVIES: MovieItem[] = [
  { id: 'f-1', title: '肖申克的救赎', rate: '9.7', cover: '' },
  { id: 'f-2', title: '星际穿越', rate: '9.4', cover: '' },
  { id: 'f-3', title: '盗梦空间', rate: '9.4', cover: '' },
  { id: 'f-4', title: '千与千寻', rate: '9.4', cover: '' },
];

const hotMovies = ref<MovieItem[]>([]);
const featuredIdx = ref(0);
const loading = ref(true);
const failedCovers = ref<Record<string, boolean>>({});

function isCoverOk(url?: string): boolean {
  return Boolean(url && !failedCovers.value[url]);
}

function markCoverFailed(url?: string) {
  if (!url) return;
  failedCovers.value = { ...failedCovers.value, [url]: true };
}

const activeList = computed(() => (hotMovies.value.length > 0 ? hotMovies.value : FALLBACK_MOVIES));
const featured = computed(() => activeList.value[featuredIdx.value % activeList.value.length] || FALLBACK_MOVIES[0]);
const sideMovies = computed(() => {
  const list = activeList.value;
  if (list.length <= 1) return [];
  const cur = featuredIdx.value % list.length;
  return [...list.slice(cur + 1), ...list.slice(0, cur)].slice(0, 3);
});

function nextFeatured() {
  if (activeList.value.length <= 1) return;
  featuredIdx.value = (featuredIdx.value + 1) % activeList.value.length;
}

let openSearchTimer: ReturnType<typeof setTimeout> | null = null;
let loadHotSeq = 0;

function openAndSearchMovie(title: string) {
  try {
    sessionStorage.setItem('zl_cinema_pending_search', title);
  } catch {}
  emit('openApp', 'cinema');
  if (openSearchTimer) clearTimeout(openSearchTimer);
  openSearchTimer = setTimeout(() => {
    openSearchTimer = null;
    window.dispatchEvent(new CustomEvent('zenlink:cinema-search', { detail: { title } }));
  }, 50);
}

async function loadHotMovies() {
  if (!canAccess.value) {
    loading.value = false;
    return;
  }
  const seq = ++loadHotSeq;
  loading.value = true;
  try {
    const { data } = await api.get<{ items: MovieItem[] }>('/cinema/douban', {
      params: { type: 'movie', tag: '热门', page_limit: 8 },
      timeout: 10000,
    });
    if (seq !== loadHotSeq) return;
    if (Array.isArray(data?.items) && data.items.length > 0) {
      hotMovies.value = data.items.slice(0, 8);
    }
  } catch {
    // silent fallback
  } finally {
    if (seq === loadHotSeq) {
      loading.value = false;
    }
  }
}

watch(canAccess, (allowed) => {
  if (allowed && hotMovies.value.length === 0) {
    void loadHotMovies();
  }
});

onMounted(() => {
  void loadHotMovies();
});

onUnmounted(() => {
  loadHotSeq += 1;
  if (openSearchTimer) {
    clearTimeout(openSearchTimer);
    openSearchTimer = null;
  }
});
</script>

<template>
  <!-- 仅管理员可用锁态 -->
  <div
    v-if="!canAccess"
    class="h-full w-full flex flex-col items-center justify-center gap-1.5 p-3 select-none cursor-pointer relative overflow-hidden text-white text-center"
    style="background: linear-gradient(135deg, #271710 0%, #171316 65%, #101014 100%)"
    @click="emit('openApp', 'cinema')"
  >
    <span class="size-9 rounded-2xl bg-white/10 ring-1 ring-white/15 flex items-center justify-center text-orange-300">
      <Lock class="size-4" />
    </span>
    <div class="text-xs font-semibold text-white">在线观影</div>
    <div class="text-[10.5px] text-white/65">仅管理员可用 · 点击登录</div>
  </div>

  <!-- 2x1 精简推荐横条 -->
  <div
    v-else-if="size === '2x1'"
    class="h-full w-full flex items-center gap-2.5 px-3 py-2 select-none cursor-pointer relative overflow-hidden text-white"
    style="background: linear-gradient(135deg, #271710 0%, #171316 65%, #101014 100%)"
    @click="emit('openApp', 'cinema')"
  >
    <img
      v-if="isCoverOk(featured.cover)"
      :src="featured.cover"
      alt=""
      referrerpolicy="no-referrer"
      class="absolute inset-0 w-full h-full object-cover opacity-25 blur-md scale-110 pointer-events-none"
      @error="markCoverFailed(featured.cover)"
    />
    <div class="relative z-10 size-11 rounded-lg overflow-hidden bg-white/10 shrink-0 flex items-center justify-center shadow">
      <img
        v-if="isCoverOk(featured.cover)"
        :src="featured.cover"
        :alt="featured.title"
        referrerpolicy="no-referrer"
        class="w-full h-full object-cover"
        @error="markCoverFailed(featured.cover)"
      />
      <Clapperboard v-else class="size-4 text-orange-400" />
    </div>
    <div class="relative z-10 min-w-0 flex-1">
      <div class="flex items-center gap-1.5 text-[10px] text-orange-300/95 font-medium whitespace-nowrap">
        <span class="shrink-0 whitespace-nowrap">今日推荐</span>
        <span v-if="featured.rate" class="inline-flex items-center gap-0.5 text-amber-400 tabular-nums shrink-0">
          <Star class="size-2.5 fill-current" />{{ featured.rate }}
        </span>
      </div>
      <div class="text-xs font-bold text-white truncate mt-0.5">{{ featured.title }}</div>
    </div>
    <button
      type="button"
      class="relative z-10 size-8 rounded-full bg-orange-500 hover:bg-orange-400 text-white flex items-center justify-center shrink-0 shadow active:scale-95 transition-all cursor-pointer"
      :title="`播放「${featured.title}」`"
      @click.stop="openAndSearchMovie(featured.title)"
    >
      <Play class="size-3.5 fill-current ml-0.5" />
    </button>
  </div>

  <!-- 2x2 Apple TV+ 风格单部精选海报推荐卡 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full w-full flex flex-col justify-between p-3 select-none cursor-pointer relative overflow-hidden text-white group"
    style="background: linear-gradient(145deg, #271710 0%, #171316 60%, #101014 100%)"
    @click="emit('openApp', 'cinema')"
  >
    <img
      v-if="isCoverOk(featured.cover)"
      :src="featured.cover"
      :alt="featured.title"
      referrerpolicy="no-referrer"
      class="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 pointer-events-none"
      @error="markCoverFailed(featured.cover)"
    />
    <div
      class="absolute inset-0 pointer-events-none"
      style="background: linear-gradient(180deg, rgba(0, 0, 0, 0.45) 0%, rgba(0, 0, 0, 0.18) 38%, rgba(0, 0, 0, 0.88) 100%)"
    />

    <!-- 顶部标签 + 换一部 -->
    <div class="relative z-10 flex items-center justify-between gap-1 min-w-0">
      <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/45 backdrop-blur-md text-[10px] font-semibold text-white/95 border border-white/15 whitespace-nowrap shrink-0">
        <Clapperboard class="size-2.5 text-orange-400 shrink-0" />
        <span class="whitespace-nowrap">{{ config?.title && config.title !== '豆瓣观影' && config.title !== '在线观影' ? config.title : '今日推荐' }}</span>
      </span>
      <div class="flex items-center gap-1 shrink-0">
        <span
          v-if="featured.rate"
          class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-black/45 backdrop-blur-md text-[10px] font-semibold text-amber-300 tabular-nums border border-white/10 whitespace-nowrap shrink-0"
        >
          <Star class="size-2.5 fill-current shrink-0" />{{ featured.rate }}
        </span>
        <button
          type="button"
          class="size-5 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md text-white/90 flex items-center justify-center border border-white/15 active:scale-90 transition-all cursor-pointer shrink-0"
          title="换一部推荐"
          @click.stop="nextFeatured"
        >
          <RefreshCw class="size-2.5" :class="loading ? 'animate-spin' : ''" />
        </button>
      </div>
    </div>

    <!-- 底部精选影片名 + 直连播放按钮 -->
    <div class="relative z-10 flex items-center justify-between gap-2 mt-auto">
      <div class="min-w-0 flex-1 text-[13.5px] font-bold leading-snug text-white line-clamp-2 drop-shadow-sm">
        {{ featured.title }}
      </div>
      <button
        type="button"
        class="size-8 rounded-full bg-orange-500 hover:bg-orange-400 text-white flex items-center justify-center shrink-0 shadow-lg active:scale-95 transition-all cursor-pointer"
        :title="`立即观看「${featured.title}」`"
        @click.stop="openAndSearchMovie(featured.title)"
      >
        <Play class="size-3.5 fill-current ml-0.5" />
      </button>
    </div>
  </div>

  <!-- 4x2 左主推海报 + 右侧 3 部热映精选 -->
  <div
    v-else
    class="h-full w-full grid grid-cols-12 select-none cursor-pointer relative overflow-hidden text-white"
    style="background: linear-gradient(145deg, #271710 0%, #171316 60%, #101014 100%)"
    @click="emit('openApp', 'cinema')"
  >
    <!-- 左侧主推 -->
    <div
      class="col-span-7 relative overflow-hidden p-3.5 flex flex-col justify-between group"
    >
      <img
        v-if="isCoverOk(featured.cover)"
        :src="featured.cover"
        :alt="featured.title"
        referrerpolicy="no-referrer"
        class="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 pointer-events-none"
        @error="markCoverFailed(featured.cover)"
      />
      <div
        class="absolute inset-0 pointer-events-none"
        style="background: linear-gradient(180deg, rgba(0, 0, 0, 0.45) 0%, rgba(0, 0, 0, 0.2) 40%, rgba(0, 0, 0, 0.9) 100%)"
      />
      <div class="relative z-10 flex items-center justify-between gap-1.5">
        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/45 backdrop-blur-md text-[10px] font-semibold text-white/95 border border-white/15 whitespace-nowrap shrink-0">
          <Clapperboard class="size-2.5 text-orange-400 shrink-0" />
          <span class="whitespace-nowrap">今日推荐</span>
        </span>
        <span
          v-if="featured.rate"
          class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-black/45 backdrop-blur-md text-[10px] font-semibold text-amber-300 tabular-nums whitespace-nowrap shrink-0"
        >
          <Star class="size-2.5 fill-current shrink-0" />{{ featured.rate }}
        </span>
      </div>
      <div class="relative z-10 flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1 text-sm font-bold text-white truncate drop-shadow-sm">
          {{ featured.title }}
        </div>
        <button
          type="button"
          class="h-7 px-2.5 rounded-full bg-orange-500 hover:bg-orange-400 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 shadow active:scale-95 transition-all cursor-pointer"
          @click.stop="openAndSearchMovie(featured.title)"
        >
          <Play class="size-3 fill-current" />
          <span>播放</span>
        </button>
      </div>
    </div>

    <!-- 右侧更多推荐 -->
    <div class="col-span-5 p-2.5 flex flex-col justify-between gap-1.5 bg-black/30 border-l border-white/10 min-w-0">
      <div class="flex items-center justify-between px-1">
        <span class="text-[10.5px] font-semibold text-white/80">更多热映</span>
        <button
          type="button"
          class="text-[10px] text-orange-300 hover:text-orange-200 inline-flex items-center gap-0.5 cursor-pointer"
          @click.stop="nextFeatured"
        >
          <RefreshCw class="size-2.5" />换一批
        </button>
      </div>
      <div class="flex-1 flex flex-col justify-center gap-1.5 min-h-0">
        <button
          v-for="m in sideMovies"
          :key="m.id || m.title"
          type="button"
          class="w-full rounded-lg bg-white/[0.07] hover:bg-white/[0.15] px-2 py-1 flex items-center gap-2 text-left transition-colors cursor-pointer min-w-0"
          @click.stop="openAndSearchMovie(m.title)"
        >
          <img
            v-if="isCoverOk(m.cover)"
            :src="m.cover"
            :alt="m.title"
            referrerpolicy="no-referrer"
            class="size-7 rounded object-cover shrink-0"
            @error="markCoverFailed(m.cover)"
          />
          <span v-else class="size-7 rounded bg-white/10 flex items-center justify-center shrink-0">
            <Clapperboard class="size-3.5 text-orange-400/80" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="text-[11px] font-medium text-white truncate">{{ m.title }}</div>
            <div v-if="m.rate" class="text-[9.5px] text-amber-400 tabular-nums">★ {{ m.rate }}</div>
          </div>
        </button>
      </div>
    </div>
  </div>
</template>
