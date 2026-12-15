<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { Clapperboard, Star, Play } from 'lucide-vue-next';
import api from '@/api/client';
import type { WidgetSize } from '@/plugins/types';

defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
}>();

const emit = defineEmits<{ openApp: [viewId: string] }>();
const hotMovies = ref<Array<{ id: string; title: string; rate: string; cover: string }>>([]);

function openAndSearchMovie(title: string) {
  try {
    sessionStorage.setItem('zl_cinema_pending_search', title);
  } catch {}
  emit('openApp', 'cinema');
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent('zenlink:cinema-search', { detail: { title } }));
  }, 50);
}

onMounted(async () => {
  try {
    const { data } = await api.get<{ items: Array<{ id: string; title: string; rate: string; cover: string }> }>(
      '/cinema/douban',
      { params: { type: 'movie', tag: '热门', page_limit: 6 }, timeout: 10000 }
    );
    if (Array.isArray(data?.items)) {
      hotMovies.value = data.items.slice(0, 4);
    }
  } catch {
    // silent fallback
  }
});
</script>

<template>
  <div
    class="h-full w-full flex flex-col justify-between p-3.5 select-none cursor-pointer relative overflow-hidden text-white"
    style="background: linear-gradient(145deg, #271710 0%, #171316 60%, #101014 100%)"
    @click="emit('openApp', 'cinema')"
  >
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="size-6 rounded-lg bg-orange-500 flex items-center justify-center shrink-0 shadow-sm">
          <Clapperboard class="size-3.5 text-white" />
        </span>
        <span class="text-xs font-semibold truncate text-white/95">
          {{ config?.title && config.title !== '豆瓣观影' ? config.title : '在线观影' }}
        </span>
      </div>
      <span class="text-[10px] text-orange-300/90 font-medium shrink-0">热映榜</span>
    </div>

    <div v-if="hotMovies.length > 0" class="grid grid-cols-2 gap-1.5 mt-2">
      <div
        v-for="m in hotMovies.slice(0, size === '4x2' ? 4 : 2)"
        :key="m.id || m.title"
        class="rounded-xl bg-white/[0.08] hover:bg-white/[0.16] transition-colors px-2 py-1.5 flex items-center gap-2 min-w-0"
        :title="`点击搜源播放「${m.title}」`"
        @click.stop="openAndSearchMovie(m.title)"
      >
        <img
          :src="m.cover"
          :alt="m.title"
          referrerpolicy="no-referrer"
          class="size-7 rounded-md object-cover shrink-0"
        />
        <div class="min-w-0 flex-1">
          <div class="text-[11px] font-medium text-white truncate">{{ m.title }}</div>
          <div v-if="m.rate" class="text-[10px] text-amber-400 inline-flex items-center gap-0.5 tabular-nums">
            <Star class="size-2.5 fill-current" />{{ m.rate }}
          </div>
        </div>
      </div>
    </div>

    <div v-else class="mt-auto flex items-center justify-between text-xs text-white/75">
      <span>豆瓣精选 · 苹果 CMS 直连播放</span>
      <Play class="size-3.5 text-orange-400 fill-current shrink-0" />
    </div>
  </div>
</template>
