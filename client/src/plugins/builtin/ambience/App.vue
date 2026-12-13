<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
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

const props = defineProps<{ active?: boolean }>();

const store = useAmbienceStore();
const mobileSidebarOpen = ref(false);

const TRACK_ICONS: Record<AmbienceTrackId, any> = {
  rain: CloudRain,
  waves: Waves,
  wind: Wind,
  fire: Flame,
  white: Radio,
  bowl: Sparkles,
};

const TIMER_OPTIONS = [0, 15, 30, 45, 60];

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  mobileSidebarHost?.register(null);
});

const masterVolModel = computed({
  get: () => [Math.round(store.masterVolume * 100)],
  set: (v: number[]) => store.setMasterVolume((v[0] ?? 70) / 100),
});

const formattedRemaining = computed(() => {
  const s = store.timerRemainingSec;
  if (s <= 0) return '';
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
});
</script>

<template>
  <div class="h-full flex relative overflow-hidden">
    <!-- Left Sidebar: Scene Presets + Sleep Timer -->
    <aside
      class="w-[244px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-3 space-y-5">
        <div class="space-y-1.5">
          <div class="px-2 text-[11px] font-medium text-muted-foreground">精选氛围预设</div>
          <button
            v-for="preset in AMBIENCE_PRESETS"
            :key="preset.id"
            type="button"
            class="w-full px-3 py-2.5 rounded-xl text-left hover:bg-muted/70 active:scale-[0.99] transition-all cursor-pointer"
            @click="store.applyPreset(preset); mobileSidebarOpen = false"
          >
            <div class="text-xs font-semibold text-foreground">{{ preset.name }}</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">{{ preset.desc }}</div>
          </button>
        </div>

        <div class="space-y-2">
          <div class="px-2 flex items-center justify-between text-[11px] font-medium text-muted-foreground">
            <span class="inline-flex items-center gap-1">
              <Timer class="size-3.5" />
              定时淡出关闭
            </span>
            <span v-if="formattedRemaining" class="tabular-nums text-primary font-semibold">
              {{ formattedRemaining }}
            </span>
          </div>
          <div class="grid grid-cols-3 gap-1.5 px-1">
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
        </div>
      </div>

      <!-- Master Control Footer -->
      <div class="p-3.5 border-t border-border/60 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 text-xs font-medium">
            <Volume2 class="size-3.5 text-muted-foreground" />
            总音量
          </span>
          <span class="text-[11px] tabular-nums text-muted-foreground">
            {{ Math.round(store.masterVolume * 100) }}%
          </span>
        </div>
        <Slider v-model="masterVolModel" :min="0" :max="100" :step="1" />
        <button
          type="button"
          class="w-full h-9 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer"
          @click="store.togglePlay()"
        >
          <Pause v-if="store.playing" class="size-3.5 fill-current" />
          <Play v-else class="size-3.5 fill-current" />
          <span>{{ store.playing ? '暂停全部声景' : '开始播放混音' }}</span>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Mixer Grid -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <div class="max-w-3xl mx-auto space-y-5">
        <div class="flex items-center justify-between gap-3">
          <div>
            <h2 class="text-lg font-semibold">自然声景混音台</h2>
            <p class="text-xs text-muted-foreground mt-0.5">
              纯本地 Web Audio 实时合成，自由叠加多路环境音
            </p>
          </div>
          <button
            type="button"
            class="md:hidden h-9 px-4 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            @click="store.togglePlay()"
          >
            <Pause v-if="store.playing" class="size-3.5 fill-current" />
            <Play v-else class="size-3.5 fill-current" />
            <span>{{ store.playing ? '暂停' : '播放' }}</span>
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div
            v-for="track in AMBIENCE_TRACKS"
            :key="track.id"
            class="rounded-2xl p-4 border transition-all"
            :class="
              store.playing && store.volumes[track.id] > 0.01
                ? 'bg-muted/50 border-primary/40 shadow-xs'
                : 'bg-muted/25 border-border/50'
            "
          >
            <div class="flex items-center justify-between gap-3 mb-3.5">
              <button
                type="button"
                class="flex items-center gap-3 min-w-0 text-left cursor-pointer flex-1"
                @click="store.toggleTrack(track.id)"
              >
                <span
                  class="size-10 rounded-2xl flex items-center justify-center text-white shrink-0 shadow-xs transition-transform active:scale-95"
                  :style="{ background: track.gradient }"
                >
                  <component :is="TRACK_ICONS[track.id]" class="size-5" />
                </span>
                <div class="min-w-0">
                  <div class="text-sm font-semibold truncate">{{ track.name }}</div>
                  <div class="text-[11px] text-muted-foreground truncate">{{ track.subtitle }}</div>
                </div>
              </button>

              <span class="text-xs font-semibold tabular-nums text-muted-foreground shrink-0">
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
        </div>
      </div>
    </main>
  </div>
</template>
