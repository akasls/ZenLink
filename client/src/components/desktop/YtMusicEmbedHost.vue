<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Minus, Maximize2 } from 'lucide-vue-next';
import { useYtMusicStore } from '@/stores/ytmusic';

const props = defineProps<{
  isYtMusicOpen?: boolean;
}>();

const music = useYtMusicStore();
const iframeRef = ref<HTMLIFrameElement | null>(null);
const collapsed = ref(false);
const pageOrigin = typeof window !== 'undefined' ? window.location.origin : '';
let handshakeTimer: ReturnType<typeof setInterval> | null = null;

// 必须保持 iframe 在可视视口内（不能移到 -9999px / opacity-0），否则浏览器与 YouTube 会拦截自动播放
const showVisibleMini = computed(() => Boolean(props.isYtMusicOpen && !collapsed.value));

function postYt(func: string, args: unknown[] = []) {
  const win = iframeRef.value?.contentWindow;
  if (!win) return;
  try {
    win.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  } catch {}
}

function sendListening() {
  const win = iframeRef.value?.contentWindow;
  if (!win) return;
  try {
    win.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
    win.postMessage(
      JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] }),
      '*'
    );
  } catch {}
}

function onIframeLoad() {
  sendListening();
  if (handshakeTimer) clearInterval(handshakeTimer);
  let tries = 0;
  handshakeTimer = setInterval(() => {
    sendListening();
    tries++;
    if (tries >= 10 && handshakeTimer) {
      clearInterval(handshakeTimer);
      handshakeTimer = null;
    }
  }, 500);
  setTimeout(() => {
    postYt('setVolume', [Math.round(music.volume * 100)]);
    postYt('unMute');
    postYt('playVideo');
  }, 500);
  // 兜底：若浏览器自动播放策略要求用户在小窗内手动点一次，3 秒后结束转圈状态避免一直卡在加载态
  setTimeout(() => {
    if (music.activeEngine === 'embed' && music.loadingTrack && !music.playing) {
      music.loadingTrack = false;
    }
  }, 3000);
}

function onWindowMessage(e: MessageEvent) {
  if (!e.origin.includes('youtube-nocookie.com') && !e.origin.includes('youtube.com')) return;
  let data: any = e.data;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return;
    }
  }
  if (!data || typeof data !== 'object') return;
  if (data.event === 'onReady') {
    postYt('setVolume', [Math.round(music.volume * 100)]);
    postYt('unMute');
    postYt('playVideo');
    return;
  }
  if (data.event === 'onStateChange' && typeof data.info === 'number') {
    music.syncEmbedState(data.info);
    return;
  }
  if (data.event === 'infoDelivery' && data.info) {
    const info = data.info;
    if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)) {
      music.syncEmbedProgress(info.currentTime, typeof info.duration === 'number' ? info.duration : undefined);
    } else if (typeof info.duration === 'number' && info.duration > 0) {
      music.syncEmbedProgress(music.currentTime, info.duration);
    }
    if (typeof info.playerState === 'number') {
      music.syncEmbedState(info.playerState);
    }
  }
}

watch(
  () => music.embedCommandSeq,
  () => {
    const cmd = music.lastEmbedCommand;
    if (!cmd) return;
    postYt(cmd.func, cmd.args);
  }
);

watch(
  () => music.embedVideoId,
  (vid) => {
    if (vid && props.isYtMusicOpen) {
      collapsed.value = false;
    }
  }
);

onMounted(() => {
  window.addEventListener('message', onWindowMessage);
});

onUnmounted(() => {
  window.removeEventListener('message', onWindowMessage);
  if (handshakeTimer) clearInterval(handshakeTimer);
});
</script>

<template>
  <div v-if="music.embedVideoId">
    <!-- 折叠后在 YTMusic 窗口内提供一个极简展开胶囊 -->
    <button
      v-if="isYtMusicOpen && collapsed"
      type="button"
      class="fixed bottom-24 right-5 z-[126] h-7 px-2.5 rounded-full bg-black/80 text-white/90 hover:bg-black text-[11px] font-medium inline-flex items-center gap-1.5 shadow-lg ring-1 ring-white/15 backdrop-blur-md whitespace-nowrap cursor-pointer"
      title="展开播放引擎画面"
      @click="collapsed = false"
    >
      <Maximize2 class="size-3" />
      <span>播放器画面</span>
    </button>

    <!-- 持久化可视播放容器：窗口打开时以精致悬浮小窗呈现确保浏览器自动播放出声；后台/折叠时保持在视口角落继续播放不中断 -->
    <div
      class="fixed transition-all duration-200 overflow-hidden bg-black"
      :class="
        showVisibleMini
          ? 'bottom-24 right-5 z-[125] w-[240px] sm:w-[272px] aspect-video rounded-2xl shadow-2xl ring-1 ring-white/20'
          : 'bottom-1 right-1 z-[110] w-[2px] h-[2px] opacity-[0.01] pointer-events-none'
      "
    >
      <button
        v-if="showVisibleMini"
        type="button"
        class="absolute top-1.5 right-1.5 z-10 size-6 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur-sm cursor-pointer transition-colors"
        title="收起到后台继续播放"
        @click="collapsed = true"
      >
        <Minus class="size-3.5" />
      </button>
      <iframe
        ref="iframeRef"
        :key="music.embedLoadKey"
        :src="`https://www.youtube.com/embed/${encodeURIComponent(music.embedVideoId)}?autoplay=1&enablejsapi=1&rel=0&playsinline=1&origin=${encodeURIComponent(pageOrigin)}`"
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerpolicy="strict-origin-when-cross-origin"
        class="w-full h-full border-0"
        @load="onIframeLoad"
      />
    </div>
  </div>
</template>
