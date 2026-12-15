<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue';
import { useYtMusicStore } from '@/stores/ytmusic';

const music = useYtMusicStore();
const iframeRef = ref<HTMLIFrameElement | null>(null);
const pageOrigin = typeof window !== 'undefined' ? window.location.origin : '';
let handshakeTimer: ReturnType<typeof setInterval> | null = null;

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
  } catch {}
}

function onIframeLoad() {
  sendListening();
  if (handshakeTimer) clearInterval(handshakeTimer);
  let tries = 0;
  handshakeTimer = setInterval(() => {
    sendListening();
    tries++;
    if (tries >= 8 && handshakeTimer) {
      clearInterval(handshakeTimer);
      handshakeTimer = null;
    }
  }, 500);
  setTimeout(() => {
    postYt('setVolume', [Math.round(music.volume * 100)]);
    postYt('playVideo');
  }, 450);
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
    postYt('playVideo');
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

onMounted(() => {
  window.addEventListener('message', onWindowMessage);
});

onUnmounted(() => {
  window.removeEventListener('message', onWindowMessage);
  if (handshakeTimer) clearInterval(handshakeTimer);
});
</script>

<template>
  <div
    v-if="music.embedVideoId"
    class="fixed -left-[9999px] -top-[9999px] w-[200px] h-[200px] opacity-0 pointer-events-none overflow-hidden"
    aria-hidden="true"
  >
    <iframe
      ref="iframeRef"
      :key="music.embedLoadKey"
      :src="`https://www.youtube-nocookie.com/embed/${encodeURIComponent(music.embedVideoId)}?autoplay=1&enablejsapi=1&rel=0&modestbranding=1&playsinline=1&origin=${encodeURIComponent(pageOrigin)}`"
      allow="autoplay; encrypted-media"
      referrerpolicy="strict-origin-when-cross-origin"
      class="w-full h-full border-0"
      @load="onIframeLoad"
    />
  </div>
</template>
