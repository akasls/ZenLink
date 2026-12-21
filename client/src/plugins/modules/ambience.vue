<script setup lang="ts">
import { computed } from 'vue';
import {
  Play,
  Pause,
  Volume2,
  Timer,
  CloudRain,
  Waves,
  Wind,
  Flame,
  Radio,
  Sparkles,
} from 'lucide-vue-next';
import {
  useAmbienceStore,
  AMBIENCE_TRACKS,
  AMBIENCE_PRESETS,
  type AmbienceTrackId,
} from '@/stores/ambience';
import { Slider } from '@/components/ui/slider';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

defineProps<{ active?: boolean }>();

const store = useAmbienceStore();

const TRACK_ICONS: Record<AmbienceTrackId, any> = {
  rain: CloudRain,
  waves: Waves,
  wind: Wind,
  fire: Flame,
  white: Radio,
  bowl: Sparkles,
};

const TIMER_OPTIONS = [0, 15, 30, 45, 60];

const masterVolModel = computed({
  get: () => [Math.round(store.masterVolume * 100)],
  set: (v: number[]) => store.setMasterVolume((v[0] ?? 70) / 100),
});

const activeTrackCount = computed(
  () => AMBIENCE_TRACKS.filter((t) => store.volumes[t.id] > 0.01).length
);

const formattedRemaining = computed(() => {
  const s = store.timerRemainingSec;
  if (s <= 0) return '';
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
});
</script>

<template>
  <!-- Full-Viewport Fluid Soundscape Mixer -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col gap-5">
      <!-- Master Play, Volume, Presets & Sleep Timer Card -->
      <section
        class="rounded-3xl p-5 border space-y-4 shrink-0"
        :style="{
          backgroundColor: 'var(--zen-window-card)',
          borderColor: 'var(--zen-glass-border)',
        }"
      >
        <div
          class="flex flex-wrap items-center justify-between gap-2.5 pb-3.5 border-b"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto scrollbar-none py-0.5">
            <button
              v-for="preset in AMBIENCE_PRESETS"
              :key="preset.id"
              type="button"
              class="shrink-0 h-7 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-primary hover:text-primary-foreground text-xs font-medium text-foreground/85 whitespace-nowrap transition-colors cursor-pointer"
              :title="preset.desc"
              @click="store.applyPreset(preset)"
            >
              {{ preset.name }}
            </button>
          </div>

          <Popover>
            <PopoverTrigger as-child>
              <button
                type="button"
                class="shrink-0 h-7 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                :class="
                  formattedRemaining
                    ? 'bg-primary/15 text-primary'
                    : 'bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground/85'
                "
                title="定时淡出关闭"
              >
                <Timer class="size-3.5 shrink-0" />
                <span class="tabular-nums">{{ formattedRemaining || '定时淡出' }}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" class="w-56 p-3 space-y-2.5">
              <div class="flex items-center justify-between text-xs font-semibold">
                <span>定时淡出关闭</span>
                <span v-if="formattedRemaining" class="tabular-nums text-primary">{{ formattedRemaining }}</span>
              </div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="mins in TIMER_OPTIONS"
                  :key="mins"
                  type="button"
                  class="h-8 rounded-xl text-xs font-medium transition-colors cursor-pointer"
                  :class="
                    store.timerMinutes === mins
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted/60 text-foreground hover:bg-muted'
                  "
                  @click="store.setSleepTimer(mins)"
                >
                  {{ mins === 0 ? '关闭' : `${mins}m` }}
                </button>
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <div class="flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
          <div class="flex items-center gap-3 shrink-0">
            <button
              type="button"
              class="h-10 px-5 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-92 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shadow-sm"
              @click="store.togglePlay()"
            >
              <Pause v-if="store.playing" class="size-3.5 fill-current" />
              <Play v-else class="size-3.5 fill-current" />
              <span>{{ store.playing ? '暂停声景' : '开始播放' }}</span>
            </button>
            <span class="text-xs text-muted-foreground tabular-nums">
              已启用 <strong class="font-mono text-foreground">{{ activeTrackCount }}</strong> 条音轨
            </span>
          </div>

          <div class="flex-1 min-w-[180px] flex items-center gap-3">
            <Volume2 class="size-4 text-muted-foreground shrink-0" />
            <Slider v-model="masterVolModel" :min="0" :max="100" :step="1" class="flex-1" />
            <span class="text-xs font-mono tabular-nums text-muted-foreground w-10 text-right shrink-0">
              {{ Math.round(store.masterVolume * 100) }}%
            </span>
          </div>
        </div>
      </section>

      <!-- Full-Width Expandable 6-Track Soundscape Grid -->
      <section class="flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 content-start">
        <div
          v-for="track in AMBIENCE_TRACKS"
          :key="track.id"
          class="rounded-3xl p-5 border flex flex-col justify-between gap-4 transition-all"
          :class="
            store.playing && store.volumes[track.id] > 0.01
              ? 'ring-2 ring-primary/35 shadow-sm'
              : ''
          "
          :style="{
            backgroundColor: 'var(--zen-window-card)',
            borderColor: 'var(--zen-glass-border)',
          }"
        >
          <div class="flex items-center justify-between gap-3">
            <button
              type="button"
              class="flex items-center gap-3.5 min-w-0 text-left cursor-pointer flex-1"
              @click="store.toggleTrack(track.id)"
            >
              <span
                class="size-11 rounded-2xl flex items-center justify-center text-white shrink-0 shadow-xs transition-transform active:scale-95"
                :style="{ background: track.gradient }"
              >
                <component :is="TRACK_ICONS[track.id]" class="size-5" />
              </span>
              <div class="min-w-0">
                <div class="text-sm font-semibold text-foreground truncate">{{ track.name }}</div>
                <div class="text-xs text-muted-foreground truncate mt-0.5">{{ track.subtitle }}</div>
              </div>
            </button>

            <span class="text-xs font-mono font-semibold tabular-nums text-muted-foreground shrink-0">
              {{ Math.round(store.volumes[track.id] * 100) }}%
            </span>
          </div>

          <Slider
            :model-value="[Math.round(store.volumes[track.id] * 100)]"
            :min="0"
            :max="100"
            :step="1"
            @update:model-value="(v) => store.setTrackVolume(track.id, (v?.[0] ?? 0) / 100)"
          />
        </div>
      </section>
    </div>
  </div>
</template>
