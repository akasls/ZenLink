import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { setDynamicIslandLiveActivity } from './island-toast';

export type AmbienceTrackId = 'rain' | 'waves' | 'wind' | 'fire' | 'white' | 'bowl';

export interface AmbienceTrackMeta {
  id: AmbienceTrackId;
  name: string;
  subtitle: string;
  gradient: string;
  accent: string;
}

export const AMBIENCE_TRACKS: AmbienceTrackMeta[] = [
  {
    id: 'rain',
    name: '绵密细雨',
    subtitle: '窗外微雨，柔和隔绝杂音',
    gradient: 'linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)',
    accent: '#38bdf8',
  },
  {
    id: 'waves',
    name: '海浪潮汐',
    subtitle: '舒缓起伏的海岸潮声',
    gradient: 'linear-gradient(135deg, #06b6d4 0%, #0f766e 100%)',
    accent: '#06b6d4',
  },
  {
    id: 'wind',
    name: '林间微风',
    subtitle: '轻拂松林的自然气流感',
    gradient: 'linear-gradient(135deg, #34d399 0%, #059669 100%)',
    accent: '#34d399',
  },
  {
    id: 'fire',
    name: '暖炉炉火',
    subtitle: '温暖低频的冬夜壁炉',
    gradient: 'linear-gradient(135deg, #fb923c 0%, #dc2626 100%)',
    accent: '#fb923c',
  },
  {
    id: 'white',
    name: '柔化白噪',
    subtitle: '护耳滤波，提升深度专注',
    gradient: 'linear-gradient(135deg, #94a3b8 0%, #475569 100%)',
    accent: '#94a3b8',
  },
  {
    id: 'bowl',
    name: '轻柔钵音',
    subtitle: '174Hz 舒缓泛音共振',
    gradient: 'linear-gradient(135deg, #a78bfa 0%, #6d28d9 100%)',
    accent: '#a78bfa',
  },
];

export interface AmbiencePreset {
  id: string;
  name: string;
  desc: string;
  mix: Partial<Record<AmbienceTrackId, number>>;
}

export const AMBIENCE_PRESETS: AmbiencePreset[] = [
  {
    id: 'rainy-study',
    name: '雨夜读书',
    desc: '细雨 + 微弱壁炉',
    mix: { rain: 0.65, fire: 0.35 },
  },
  {
    id: 'ocean-calm',
    name: '海边放空',
    desc: '潮汐海浪 + 林间微风',
    mix: { waves: 0.7, wind: 0.3 },
  },
  {
    id: 'deep-code',
    name: '深度编码',
    desc: '柔化白噪 + 细雨',
    mix: { white: 0.35, rain: 0.45 },
  },
  {
    id: 'zen-meditate',
    name: '禅意冥想',
    desc: '轻柔钵音 + 林间微风',
    mix: { bowl: 0.45, wind: 0.35 },
  },
];

interface RunningNode {
  stop: () => void;
  gain: GainNode;
}

function createNoiseBuffer(ctx: AudioContext, type: 'white' | 'pink' | 'brown'): AudioBuffer {
  const length = ctx.sampleRate * 3;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  if (type === 'white') {
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.45;
    }
  } else if (type === 'pink') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
      b6 = white * 0.115926;
    }
  } else {
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = data[i];
      data[i] *= 2.4;
    }
  }
  return buffer;
}

export const useAmbienceStore = defineStore('ambience', () => {
  const playing = ref(false);

  watch(
    playing,
    (active) => setDynamicIslandLiveActivity('ambience', active),
    { immediate: true }
  );
  const masterVolume = ref(0.7);
  const volumes = ref<Record<AmbienceTrackId, number>>({
    rain: 0.6,
    waves: 0,
    wind: 0,
    fire: 0.3,
    white: 0,
    bowl: 0,
  });
  const timerMinutes = ref(0);
  const timerRemainingSec = ref(0);

  let audioCtx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  const activeNodes = new Map<AmbienceTrackId, RunningNode>();
  let countdownHandle: ReturnType<typeof setInterval> | null = null;

  const activeTracks = computed(() =>
    AMBIENCE_TRACKS.filter((t) => volumes.value[t.id] > 0.01)
  );

  function ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
      audioCtx = new Ctx();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = masterVolume.value;
      masterGain.connect(audioCtx.destination);
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    return audioCtx;
  }

  function buildTrackNode(ctx: AudioContext, id: AmbienceTrackId, dest: AudioNode): RunningNode {
    const gain = ctx.createGain();
    gain.gain.value = volumes.value[id];
    gain.connect(dest);

    const stoppables: Array<{ stop: () => void }> = [];

    if (id === 'bowl') {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const subGain = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.value = 174;
      osc2.type = 'sine';
      osc2.frequency.value = 348.5;
      subGain.gain.value = 0.22;
      lfo.type = 'sine';
      lfo.frequency.value = 0.14;
      lfoGain.gain.value = 0.08;
      lfo.connect(lfoGain);
      lfoGain.connect(subGain.gain);
      osc1.connect(subGain);
      osc2.connect(subGain);
      subGain.connect(gain);
      osc1.start();
      osc2.start();
      lfo.start();
      stoppables.push(osc1, osc2, lfo);
    } else {
      const noiseType = id === 'waves' || id === 'fire' ? 'brown' : id === 'white' ? 'white' : 'pink';
      const src = ctx.createBufferSource();
      src.buffer = createNoiseBuffer(ctx, noiseType);
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      if (id === 'rain') {
        filter.type = 'bandpass';
        filter.frequency.value = 1250;
        filter.Q.value = 0.55;
      } else if (id === 'waves') {
        filter.type = 'lowpass';
        filter.frequency.value = 480;
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = 0.11;
        lfoGain.gain.value = 260;
        lfo.connect(lfoGain);
        lfoGain.connect(filter.frequency);
        lfo.start();
        stoppables.push(lfo);
      } else if (id === 'wind') {
        filter.type = 'bandpass';
        filter.frequency.value = 460;
        filter.Q.value = 2.2;
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = 0.08;
        lfoGain.gain.value = 210;
        lfo.connect(lfoGain);
        lfoGain.connect(filter.frequency);
        lfo.start();
        stoppables.push(lfo);
      } else if (id === 'fire') {
        filter.type = 'lowpass';
        filter.frequency.value = 340;
      } else {
        filter.type = 'lowpass';
        filter.frequency.value = 5200;
      }

      src.connect(filter);
      filter.connect(gain);
      src.start();
      stoppables.push(src);
    }

    return {
      gain,
      stop: () => {
        for (const s of stoppables) {
          try {
            s.stop();
          } catch {}
        }
        try {
          gain.disconnect();
        } catch {}
      },
    };
  }

  function syncAudioGraph() {
    if (!playing.value) {
      for (const node of activeNodes.values()) node.stop();
      activeNodes.clear();
      if (audioCtx && audioCtx.state === 'running') {
        audioCtx.suspend().catch(() => {});
      }
      return;
    }

    const ctx = ensureAudioContext();
    if (!ctx || !masterGain) return;
    masterGain.gain.setTargetAtTime(masterVolume.value, ctx.currentTime, 0.08);

    for (const track of AMBIENCE_TRACKS) {
      const vol = volumes.value[track.id];
      const existing = activeNodes.get(track.id);
      if (vol > 0.01) {
        if (existing) {
          existing.gain.gain.setTargetAtTime(vol, ctx.currentTime, 0.08);
        } else {
          activeNodes.set(track.id, buildTrackNode(ctx, track.id, masterGain));
        }
      } else if (existing) {
        existing.stop();
        activeNodes.delete(track.id);
      }
    }
  }

  function togglePlay() {
    if (!playing.value && activeTracks.value.length === 0) {
      volumes.value.rain = 0.6;
    }
    playing.value = !playing.value;
    syncAudioGraph();
    if (!playing.value) clearSleepTimer();
  }

  function toggleTrack(id: AmbienceTrackId) {
    if (volumes.value[id] > 0.01) {
      volumes.value[id] = 0;
    } else {
      volumes.value[id] = 0.6;
      if (!playing.value) playing.value = true;
    }
    if (activeTracks.value.length === 0) {
      playing.value = false;
    }
    syncAudioGraph();
  }

  function setTrackVolume(id: AmbienceTrackId, val: number) {
    volumes.value[id] = Math.max(0, Math.min(1, val));
    if (volumes.value[id] > 0.01 && !playing.value) {
      playing.value = true;
    } else if (activeTracks.value.length === 0) {
      playing.value = false;
    }
    syncAudioGraph();
  }

  function setMasterVolume(val: number) {
    masterVolume.value = Math.max(0, Math.min(1, val));
    syncAudioGraph();
  }

  function applyPreset(preset: AmbiencePreset) {
    for (const t of AMBIENCE_TRACKS) {
      volumes.value[t.id] = preset.mix[t.id] ?? 0;
    }
    playing.value = true;
    syncAudioGraph();
  }

  let sleepEndsAt = 0;
  let visibilityBound = false;

  function onVisibilityChange() {
    if (!document.hidden && countdownHandle) tickSleepTimer();
  }

  function clearSleepTimer() {
    if (countdownHandle) {
      clearInterval(countdownHandle);
      countdownHandle = null;
    }
    sleepEndsAt = 0;
    timerMinutes.value = 0;
    timerRemainingSec.value = 0;
  }

  function tickSleepTimer() {
    if (!playing.value || !sleepEndsAt) {
      clearSleepTimer();
      return;
    }
    const left = Math.ceil((sleepEndsAt - Date.now()) / 1000);
    if (left <= 0) {
      playing.value = false;
      syncAudioGraph();
      clearSleepTimer();
    } else if (left !== timerRemainingSec.value) {
      timerRemainingSec.value = left;
    }
  }

  if (typeof document !== 'undefined' && !visibilityBound) {
    visibilityBound = true;
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function dispose() {
    clearSleepTimer();
    playing.value = false;
    setDynamicIslandLiveActivity('ambience', false);
    for (const node of activeNodes.values()) node.stop();
    activeNodes.clear();
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
      masterGain = null;
    }
    if (typeof document !== 'undefined' && visibilityBound) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = false;
    }
  }

  function setSleepTimer(minutes: number) {
    clearSleepTimer();
    if (minutes <= 0) return;
    timerMinutes.value = minutes;
    timerRemainingSec.value = minutes * 60;
    sleepEndsAt = Date.now() + minutes * 60 * 1000;
    if (!playing.value) {
      if (activeTracks.value.length === 0) volumes.value.rain = 0.6;
      playing.value = true;
      syncAudioGraph();
    }
    countdownHandle = setInterval(tickSleepTimer, 500);
  }

  return {
    playing,
    masterVolume,
    volumes,
    activeTracks,
    timerMinutes,
    timerRemainingSec,
    togglePlay,
    toggleTrack,
    setTrackVolume,
    setMasterVolume,
    applyPreset,
    setSleepTimer,
    clearSleepTimer,
    dispose,
  };
});
