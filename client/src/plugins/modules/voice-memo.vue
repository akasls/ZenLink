<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted } from 'vue';
import { Mic, Square, Play, Pause, Download, Trash2, Upload, Volume2 } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

interface VoiceClip {
  id: string;
  title: string;
  url: string;
  durationSec: number;
  createdAt: string;
  mimeType: string;
}

const clips = ref<VoiceClip[]>([]);
const activeClipId = ref<string | null>(null);
const recording = ref(false);
const recordSec = ref(0);
const playing = ref(false);
const playCurrent = ref(0);
const playDuration = ref(0);
const playbackRate = ref(1);
const bars = ref<number[]>(Array.from({ length: 40 }, () => 8));
const mobileSidebarOpen = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

let mediaRecorder: MediaRecorder | null = null;
let mediaStream: MediaStream | null = null;
let audioCtx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let animFrame = 0;
let recordTimer: ReturnType<typeof setInterval> | null = null;
let chunks: Blob[] = [];
const audioEl = typeof Audio !== 'undefined' ? new Audio() : null;

const activeClip = computed(() => clips.value.find((c) => c.id === activeClipId.value) ?? null);

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatNow(): string {
  const d = new Date();
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function updateWaveform() {
  if (!analyser || !recording.value) return;
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(data);
  const step = Math.max(1, Math.floor(data.length / 40));
  const next: number[] = [];
  for (let i = 0; i < 40; i++) {
    const val = data[i * step] ?? 0;
    next.push(Math.max(8, Math.round((val / 255) * 96)));
  }
  bars.value = next;
  animFrame = requestAnimationFrame(updateWaveform);
}

function stopAudioResources() {
  if (animFrame) {
    cancelAnimationFrame(animFrame);
    animFrame = 0;
  }
  if (recordTimer) {
    clearInterval(recordTimer);
    recordTimer = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  analyser = null;
  bars.value = Array.from({ length: 40 }, () => 8);
}

async function toggleRecord() {
  if (recording.value) {
    mediaRecorder?.stop();
    recording.value = false;
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    toast.warning('当前浏览器环境不支持麦克风录音，可点击导入本地音频文件');
    return;
  }
  try {
    pausePlayback();
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      audioCtx = new Ctx();
      const source = audioCtx.createMediaStreamSource(mediaStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
    }

    chunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
    mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);
    const startSec = Date.now();
    recordSec.value = 0;

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      const durationSec = Math.max(1, Math.round((Date.now() - startSec) / 1000));
      const blob = new Blob(chunks, { type: mediaRecorder?.mimeType || 'audio/webm' });
      const url = URL.createObjectURL(blob);
      const id = `vm-${Date.now()}`;
      clips.value.unshift({
        id,
        title: `新录音 ${clips.value.length + 1}`,
        url,
        durationSec,
        createdAt: formatNow(),
        mimeType: blob.type,
      });
      activeClipId.value = id;
      stopAudioResources();
      toast.success('录音已保存到当前会话');
    };

    mediaRecorder.start();
    recording.value = true;
    recordTimer = setInterval(() => {
      recordSec.value += 1;
    }, 1000);
    updateWaveform();
  } catch {
    stopAudioResources();
    toast.error('未获取到麦克风权限，请检查浏览器权限设置');
  }
}

function handleImportAudio(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const url = URL.createObjectURL(file);
  const id = `vm-${Date.now()}`;
  const title = file.name.replace(/\.[^.]+$/, '') || '导入音频';
  clips.value.unshift({
    id,
    title,
    url,
    durationSec: 0,
    createdAt: formatNow(),
    mimeType: file.type || 'audio/mpeg',
  });
  activeClipId.value = id;
  selectClip(id);
  toast.success(`已导入「${title}」`);
}

function pausePlayback() {
  if (!audioEl) return;
  audioEl.pause();
  playing.value = false;
}

function selectClip(id: string) {
  activeClipId.value = id;
  mobileSidebarOpen.value = false;
  pausePlayback();
  const clip = clips.value.find((c) => c.id === id);
  if (audioEl && clip) {
    audioEl.src = clip.url;
    audioEl.playbackRate = playbackRate.value;
    playCurrent.value = 0;
    playDuration.value = clip.durationSec;
  }
}

function togglePlayback() {
  if (!audioEl || !activeClip.value) return;
  if (audioEl.src !== activeClip.value.url) {
    audioEl.src = activeClip.value.url;
  }
  audioEl.playbackRate = playbackRate.value;
  if (playing.value) {
    audioEl.pause();
    playing.value = false;
  } else {
    audioEl.play().then(() => {
      playing.value = true;
    }).catch(() => {
      toast.error('无法播放该音频');
    });
  }
}

function setRate(r: number) {
  playbackRate.value = r;
  if (audioEl) audioEl.playbackRate = r;
}

function seekTo(e: Event) {
  if (!audioEl) return;
  const val = Number((e.target as HTMLInputElement).value);
  audioEl.currentTime = val;
  playCurrent.value = val;
}

function downloadClip(clip: VoiceClip) {
  const ext = clip.mimeType.includes('mp4') ? 'm4a' : clip.mimeType.includes('mpeg') ? 'mp3' : 'webm';
  const a = document.createElement('a');
  a.href = clip.url;
  a.download = `${clip.title.replace(/[\\/:*?"<>|]/g, '_')}.${ext}`;
  a.click();
}

function deleteClip(id: string) {
  const idx = clips.value.findIndex((c) => c.id === id);
  if (idx < 0) return;
  const [removed] = clips.value.splice(idx, 1);
  if (activeClipId.value === id) {
    pausePlayback();
    activeClipId.value = clips.value[0]?.id ?? null;
  }
  if (removed) URL.revokeObjectURL(removed.url);
}

if (audioEl) {
  audioEl.addEventListener('timeupdate', () => {
    playCurrent.value = audioEl.currentTime || 0;
  });
  audioEl.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      playDuration.value = audioEl.duration;
      const clip = activeClip.value;
      if (clip && clip.durationSec === 0) clip.durationSec = Math.round(audioEl.duration);
    }
  });
  audioEl.addEventListener('ended', () => {
    playing.value = false;
    playCurrent.value = 0;
  });
}

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>('zenWindowMobileSidebar', null);
function syncMobileSidebar() {
  if (props.active === false) return;
  windowMobileSidebar?.register(() => {
    mobileSidebarOpen.value = !mobileSidebarOpen.value;
  });
}
watch(() => props.active, (val) => {
  if (val !== false) syncMobileSidebar();
});
onMounted(syncMobileSidebar);
onUnmounted(() => {
  if (recording.value) mediaRecorder?.stop();
  stopAudioResources();
  pausePlayback();
  clips.value.forEach((c) => URL.revokeObjectURL(c.url));
  if (props.active !== false) windowMobileSidebar?.register(null);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative">
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px]"
      aria-hidden="true"
      @click="mobileSidebarOpen = false"
    />

    <!-- Left Sidebar: Recordings List -->
    <aside
      class="w-64 border-r flex-col shrink-0 overflow-hidden z-20"
      :class="mobileSidebarOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="p-3 border-b flex items-center justify-between gap-2 shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <span class="text-xs font-semibold text-foreground">所有录音 ({{ clips.length }})</span>
        <button
          type="button"
          class="h-7 px-2.5 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-[11px] font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
          @click="fileInputRef?.click()"
        >
          <Upload class="size-3" />
          <span>导入音频</span>
        </button>
        <input ref="fileInputRef" type="file" accept="audio/*" class="hidden" @change="handleImportAudio" />
      </div>

      <div class="flex-1 overflow-y-auto p-2 space-y-1">
        <div v-if="clips.length === 0" class="py-12 px-3 text-center text-xs text-muted-foreground">
          点击右侧红色按钮开始录音，或导入本地音频文件试听
        </div>
        <div
          v-for="clip in clips"
          :key="clip.id"
          class="group flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl cursor-pointer transition-colors"
          :class="activeClipId === clip.id ? 'bg-primary text-primary-foreground shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.05]'"
          @click="selectClip(clip.id)"
        >
          <div class="min-w-0">
            <div class="text-xs font-semibold truncate">{{ clip.title }}</div>
            <div class="text-[10px] tabular-nums mt-0.5" :class="activeClipId === clip.id ? 'opacity-80' : 'text-muted-foreground'">
              {{ clip.createdAt }} · {{ fmtSec(clip.durationSec) }}
            </div>
          </div>
          <button
            type="button"
            class="opacity-0 group-hover:opacity-100 size-6 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-all"
            :class="activeClipId === clip.id ? 'hover:bg-black/15 text-primary-foreground' : 'hover:bg-destructive/15 text-muted-foreground hover:text-destructive'"
            title="删除"
            @click.stop="deleteClip(clip.id)"
          >
            <Trash2 class="size-3" />
          </button>
        </div>
      </div>
    </aside>

    <!-- Main Stage -->
    <section class="flex-1 min-w-0 flex flex-col justify-between p-6 overflow-y-auto">
      <!-- Top Playback Card (when clip selected) -->
      <div v-if="activeClip && !recording" class="max-w-lg w-full mx-auto rounded-2xl border p-5 bg-card/85 space-y-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex items-center justify-between gap-3">
          <input
            v-model="activeClip.title"
            type="text"
            class="flex-1 min-w-0 bg-transparent text-base font-bold text-foreground outline-none"
          />
          <button
            type="button"
            class="h-7 px-2.5 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-xs text-foreground inline-flex items-center gap-1 cursor-pointer shrink-0"
            @click="downloadClip(activeClip)"
          >
            <Download class="size-3" />
            <span>导出</span>
          </button>
        </div>

        <div class="space-y-1.5">
          <input
            type="range"
            min="0"
            :max="Math.max(1, playDuration)"
            step="0.1"
            :value="playCurrent"
            class="w-full accent-rose-500 cursor-pointer"
            @input="seekTo"
          />
          <div class="flex items-center justify-between text-[11px] font-mono tabular-nums text-muted-foreground">
            <span>{{ fmtSec(playCurrent) }}</span>
            <span>{{ fmtSec(playDuration) }}</span>
          </div>
        </div>

        <div class="flex items-center justify-between gap-3">
          <button
            type="button"
            class="h-9 px-5 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
            @click="togglePlayback"
          >
            <Pause v-if="playing" class="size-3.5" />
            <Play v-else class="size-3.5" />
            <span>{{ playing ? '暂停' : '播放' }}</span>
          </button>

          <div class="inline-flex items-center gap-1 bg-foreground/[0.06] p-0.5 rounded-full">
            <button
              v-for="r in [0.75, 1, 1.25, 1.5, 2]"
              :key="r"
              type="button"
              class="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold cursor-pointer transition-all"
              :class="playbackRate === r ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'"
              @click="setRate(r)"
            >
              {{ r }}×
            </button>
          </div>
        </div>
      </div>

      <!-- Center Live Waveform Visualizer -->
      <div class="my-auto py-8 flex flex-col items-center gap-4">
        <div class="w-full max-w-lg h-28 rounded-2xl border bg-card/70 px-4 flex items-center justify-center gap-1 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <span
            v-for="(h, idx) in bars"
            :key="idx"
            class="flex-1 max-w-[6px] rounded-full transition-[height] duration-75"
            :class="recording ? 'bg-rose-500' : 'bg-foreground/20'"
            :style="{ height: `${h}%` }"
          />
        </div>
        <div class="text-3xl font-mono font-light tabular-nums tracking-wider" :class="recording ? 'text-rose-500' : 'text-muted-foreground'">
          {{ fmtSec(recordSec) }}
        </div>
        <p class="text-xs text-muted-foreground flex items-center gap-1.5">
          <Volume2 class="size-3.5" />
          <span>{{ recording ? '正在离线录制（仅保存在本机浏览器内存，不上传服务器）' : '点击下方红色按钮开始录音' }}</span>
        </p>
      </div>

      <!-- Bottom iOS Red Record Shutter -->
      <div class="flex items-center justify-center pb-2">
        <button
          type="button"
          class="size-16 rounded-full border-4 border-foreground/20 flex items-center justify-center transition-all cursor-pointer active:scale-95"
          :title="recording ? '停止录音' : '开始录音'"
          @click="toggleRecord"
        >
          <span
            class="transition-all duration-200 bg-rose-500 flex items-center justify-center text-white shadow-md"
            :class="recording ? 'size-6 rounded-md' : 'size-12 rounded-full'"
          >
            <Square v-if="recording" class="size-3 fill-white" />
            <Mic v-else class="size-5" />
          </span>
        </button>
      </div>
    </section>
  </div>
</template>
